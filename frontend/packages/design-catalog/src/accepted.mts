import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { brotliCompressSync, brotliDecompressSync, constants } from "node:zlib";

import { z } from "zod";

import type { AcceptedState } from "./catalog/acceptedStates.ts";
import { sourceFile } from "./resources.mts";
import {
  archivedCatalog,
  fileHashes,
  parseSnapshot,
  replayDirectory,
  revisionId,
  sha256,
  snapshotFile,
} from "./snapshot.mts";

export const acceptedLog = "design/accepted.json";

const digest = z.string().regex(/^[a-f0-9]{64}$/u);
export const signature = z
  .string()
  .trim()
  .min(1)
  .max(1500)
  .regex(/^[^\p{Cc}]+$/u);
// Значения уходят в аргументы design:review, поэтому не могут начинаться с дефиса.
const label = z.string().regex(/^[^\s\p{Cc}-][^\p{Cc}]{0,300}$/u);
const conditions = {
  profile: label.optional(),
  fixture: label.optional(),
  scenario: label.optional(),
  through: z
    .string()
    .regex(/^[1-9]\d*$/u)
    .optional(),
  variant: label.optional(),
  area: label.optional(),
  full: z.literal(true).optional(),
};
const scope = z.strictObject({
  frames: z.array(label).min(1),
  devices: z.array(z.string().regex(/^\d+x\d+$/u)).min(1),
  ...conditions,
});
const approval = z.strictObject({
  // Без ревизии запись снимает закрепление.
  revision: digest.optional(),
  owner: signature,
  reason: signature,
  date: z.iso.date(),
  report: digest.optional(),
  thread: z
    .string()
    .regex(/^[\w-]{1,128}$/u)
    .optional(),
  // Ревизия, чей Vue перенесли в HTML.
  adopted: digest.optional(),
  scope: z.array(scope).min(1),
});
const log = z.array(approval);

export type Approval = z.infer<typeof approval>;
export type Scope = z.infer<typeof scope>;
export type Conditions = Omit<Scope, "frames" | "devices">;
export type Check = Conditions & { frame: string; device: string };
export interface Accepted {
  check: Check;
  approval: Approval & { revision: string };
  previous?: string;
}

export function readAccepted(directory: string): Approval[] {
  if (!existsSync(join(directory, acceptedLog))) {
    return [];
  }
  const parsed = log.safeParse(
    JSON.parse(readFileSync(sourceFile(directory, acceptedLog), "utf8")),
  );
  if (!parsed.success) {
    throw new Error(
      "Некорректный " + acceptedLog + ": " + parsed.error.message,
    );
  }
  return parsed.data;
}

export function conditionsOf(input: Conditions): Conditions {
  return Object.fromEntries(
    Object.keys(conditions).flatMap((name) => {
      const value = input[name as keyof Conditions];
      return value ? [[name, value]] : [];
    }),
  );
}

export function checkKey(check: Check) {
  return JSON.stringify([check.frame, check.device, conditionsOf(check)]);
}

// Для каждого состояния в своих условиях действует последняя запись журнала.
export function acceptedChecks(entries: Approval[]) {
  const checks = new Map<string, Accepted>();
  const history = new Map<string, string[]>();
  for (const entry of entries) {
    const { revision } = entry;
    for (const { frames, devices, ...rest } of entry.scope) {
      for (const frame of frames) {
        for (const device of devices) {
          const check = { frame, device, ...conditionsOf(rest) };
          const key = checkKey(check);
          if (!revision) {
            checks.delete(key);
            continue;
          }
          const revisions = history.get(key) ?? [];
          revisions.push(revision);
          history.set(key, revisions);
          checks.set(key, {
            check,
            approval: { ...entry, revision },
            previous: revisions.filter((id) => id !== revision).at(-1),
          });
        }
      }
    }
  }
  return checks;
}

// Одинаковые условия собираются вместе. Так журнал остаётся коротким,
// а каждая группа превращается ровно в один запуск design:review.
export function groupChecks(checks: Iterable<Check>): Scope[] {
  const states = new Map<string, { check: Check; devices: Set<string> }>();
  for (const check of checks) {
    const key = JSON.stringify([check.frame, conditionsOf(check)]);
    const state = states.get(key) ?? { check, devices: new Set() };
    state.devices.add(check.device);
    states.set(key, state);
  }
  const groups = new Map<string, Scope>();
  for (const { check, devices } of states.values()) {
    const shared = { devices: [...devices].sort(), ...conditionsOf(check) };
    // Сценарий запускается только для одного состояния.
    const key = JSON.stringify([shared, check.scenario && check.frame]);
    const group = groups.get(key) ?? { frames: [], ...shared };
    group.frames.push(check.frame);
    groups.set(key, group);
  }
  return [...groups.values()];
}

function archiveFile(revision: string) {
  return "design/accepted/" + digest.parse(revision) + ".br";
}

const archive = z.strictObject({
  files: z.record(
    z.string(),
    z.union([z.string(), z.strictObject({ base64: z.string() })]),
  ),
  replay: z.string(),
});

export function packRevision(root: string, app: string, revision: string) {
  const { dir, files, legacy, replayAvailable } = archivedCatalog(
    root,
    app,
    revision,
  );
  if (legacy || !replayAvailable) {
    throw new Error(
      "У ревизии нет архива сценариев, её нельзя закрепить. Повторите design:export.",
    );
  }
  const { replay } = parseSnapshot(
    JSON.parse(readFileSync(sourceFile(dir, snapshotFile), "utf8")),
    app,
  );
  const windows: string[] = [];
  const text = JSON.stringify({
    files: Object.fromEntries(
      Object.keys(files).map((path) => {
        const bytes = readFileSync(sourceFile(dir, path));
        const content = bytes.toString("utf8");
        if (!Buffer.from(content).equals(bytes)) {
          return [path, { base64: bytes.toString("base64") }];
        }
        if (!path.startsWith("opendesign-build/") && content.includes("\r\n")) {
          windows.push(path);
        }
        return [path, content];
      }),
    ),
    replay: readFileSync(
      sourceFile(replayDirectory(root, app), replay + ".json"),
      "utf8",
    ),
  });
  // Git приведёт исходники к LF. В CI такой макет выглядел бы изменённым.
  if (windows.length) {
    throw new Error(
      "Переведите макет на концы строк LF и повторите экспорт: " +
        windows.join(", "),
    );
  }
  return {
    path: archiveFile(revision),
    bytes: brotliCompressSync(text, {
      params: {
        [constants.BROTLI_PARAM_LGWIN]: constants.BROTLI_MAX_WINDOW_BITS,
        [constants.BROTLI_PARAM_SIZE_HINT]: Buffer.byteLength(text),
      },
    }),
  };
}

// Возвращает false, если ревизии нет ни в dist, ни в Git. Содержимое сверяется
// с именем до переноса в rev/, поэтому подменить архив под прежним именем нельзя.
export function restoreRevision(
  workspace: { root: string; id: string; directory: string },
  revision: string,
  target = join(workspace.root, "dist/design", workspace.id, "rev"),
) {
  const { root, id, directory } = workspace;
  const published = join(target, digest.parse(revision));
  const file = archiveFile(revision);
  if (!existsSync(join(directory, file))) {
    return existsSync(published);
  }
  const replays = replayDirectory(root, id);
  if (existsSync(published)) {
    const snapshot = join(published, snapshotFile);
    const name =
      existsSync(snapshot) &&
      JSON.parse(readFileSync(snapshot, "utf8")).replay + ".json";
    if (name && existsSync(join(replays, name))) {
      return true;
    }
  }
  const damaged = new Error("Повреждён архив принятой ревизии: " + file);
  let data: z.infer<typeof archive>;
  try {
    data = archive.parse(
      JSON.parse(
        brotliDecompressSync(readFileSync(sourceFile(directory, file)), {
          maxOutputLength: 256 * 1024 * 1024,
        }).toString("utf8"),
      ),
    );
    // Разбор описи отклоняет пути за пределами папки до первой записи на диск.
    const text = data.files[snapshotFile];
    const snapshot = parseSnapshot(JSON.parse(text as string), id);
    const listed = Object.keys({ ...snapshot.files, [snapshotFile]: "" });
    if (
      sha256(data.replay) !== snapshot.replay ||
      listed.length !== Object.keys(data.files).length ||
      listed.some((path) => !Object.hasOwn(data.files, path))
    ) {
      throw damaged;
    }
    mkdirSync(replays, { recursive: true });
    if (realpathSync(replays) !== replays) {
      throw new Error("Путь к сценариям ведёт через ссылку");
    }
    const steps = join(replays, snapshot.replay + ".json");
    if (!existsSync(steps)) {
      writeFileSync(steps, data.replay);
    }
  } catch (cause) {
    throw cause === damaged ? damaged : new Error(damaged.message, { cause });
  }
  if (existsSync(published)) {
    return true;
  }
  mkdirSync(target, { recursive: true });
  if (realpathSync(target) !== target) {
    throw new Error("Путь к ревизиям ведёт через ссылку: " + target);
  }
  // Рядом с приложением, а не внутри него: папку приложения отдают на хостинг.
  const staging = mkdtempSync(join(root, "dist/design/.restore-"));
  try {
    const bundle = join(staging, "bundle");
    for (const [path, content] of Object.entries(data.files)) {
      const destination = join(bundle, path);
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(
        destination,
        typeof content === "string"
          ? content
          : Buffer.from(content.base64, "base64"),
      );
    }
    if (revisionId(fileHashes(bundle)) !== revision) {
      throw damaged;
    }
    try {
      renameSync(bundle, published);
    } catch (error) {
      // Соседний процесс мог распаковать ту же ревизию раньше.
      if (!existsSync(published)) {
        throw error;
      }
    }
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  return true;
}

export function acceptedRevisions(entries: Approval[]) {
  return [
    ...new Set(
      [...acceptedChecks(entries).values()].map((row) => row.approval.revision),
    ),
  ].sort();
}

// Список для витрины. В публикацию не попадают имена и причины решений.
export function acceptedStates(
  entries: Approval[],
  development = false,
): AcceptedState[] {
  return [...acceptedChecks(entries).values()].map(
    ({ check, approval: { revision, date, owner, reason }, previous }) => ({
      ...check,
      revision,
      date,
      previous,
      ...(development ? { owner, reason } : {}),
    }),
  );
}
