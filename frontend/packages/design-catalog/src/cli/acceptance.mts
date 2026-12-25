import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";

import { z } from "zod";

import { reviewRows } from "./decisions.mts";
import { changedFrames } from "./impact.mts";
import { readReview } from "./read-review.mts";
import type { ReviewRow } from "./review-report.mts";
import type { Workspace } from "./workspace.mts";
import {
  acceptedChecks,
  acceptedLog,
  acceptedStates,
  checkKey,
  conditionsOf,
  groupChecks,
  packRevision,
  readAccepted,
  restoreRevision,
  signature,
  type Approval,
  type Check,
  type Conditions,
  type Scope,
} from "../accepted.mts";
import { acceptedResource } from "../catalog/acceptedStates.ts";
import { coverage } from "../catalog/coverage.ts";
import {
  captureDesignBase,
  changesDiff,
  DesignWriteConflict,
  withDesignWrite,
} from "../designWrite.mts";
import { sourceFile } from "../resources.mts";
import { archivedCatalog, sha256 } from "../snapshot.mts";

const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const target = {
  frame: signature.optional(),
  all: z.literal(true).optional(),
  device: z
    .string()
    .regex(/^\d+x\d+$/u)
    .optional(),
  owner: signature,
  reason: signature,
  thread: z
    .string()
    .regex(/^[\w-]{1,128}$/u)
    .optional(),
};
const filters = {
  profile: signature.optional(),
  fixture: signature.optional(),
  scenario: signature.optional(),
  through: signature.optional(),
  variant: signature.optional(),
  area: signature.optional(),
};
const choice = z
  .discriminatedUnion("operation", [
    z.strictObject({
      operation: z.literal("accept"),
      report: digest,
      group: z
        .string()
        .regex(/^[a-f0-9]{16}$/u)
        .optional(),
      ...target,
    }),
    z.strictObject({
      operation: z.enum(["restore", "release"]),
      ...filters,
      ...target,
    }),
  ])
  .refine(
    (value) =>
      [value.frame, value.all, "group" in value && value.group].filter(Boolean)
        .length === 1,
    { message: "Укажите одно из --frame, --group или --all." },
  );

export function rowCheck({ entry, viewport, selection }: ReviewRow): Check {
  return {
    frame: entry.id,
    device: viewport.width + "x" + viewport.height,
    ...conditionsOf(selection as Conditions),
  };
}

// Принимается макет, поэтому расхождение с Vue не мешает. Мешает только то,
// из-за чего владелец не мог увидеть сам макет.
function refusal(row: ReviewRow, adopt: boolean) {
  const { html, verdict } = row;
  if (row.coverage.purpose === "documentation") {
    return "справочник не закрепляется";
  }
  if (!html?.image || html.status !== "ok") {
    return "нет исправного кадра HTML";
  }
  if (html.violations?.length) {
    return "в HTML есть ошибки доступности";
  }
  if (adopt && !verdict.verified) {
    return "HTML ещё не совпал с выбранной версией Vue";
  }
}

function acceptance(
  selected: Workspace,
  input: Extract<z.infer<typeof choice>, { operation: "accept" }>,
  entries: Approval[],
) {
  const report = readReview(selected.root, selected.id, input.report);
  const adopt = report.intent === "adopt";
  if (adopt && !report.previous) {
    throw new Error("В отчёте нет выбранной прежней версии Vue.");
  }
  const rows = reviewRows(report, input).filter(
    (row) => !input.all || row.coverage.purpose !== "documentation",
  );
  const blocked = rows.flatMap((row) => {
    const reason = refusal(row, adopt);
    return reason
      ? [row.entry.id + " " + rowCheck(row).device + " — " + reason]
      : [];
  });
  if (blocked.length) {
    throw new Error("Макет нельзя принять.\n" + blocked.join("\n"));
  }
  const current = acceptedChecks(entries);
  const changes = rows.flatMap((row) => {
    const check = rowCheck(row);
    const from = current.get(checkKey(check))?.approval.revision;
    const { verdict } = row;
    // Неизменный макет остаётся на прежней базе. Иначе каждая публикация
    // добавляла бы в Git архив без нового решения.
    const same =
      from === report.revision ||
      (!!from &&
        from === report.previous &&
        verdict.design === "unchanged" &&
        !verdict.referenceInputsChanged &&
        !verdict.scenariosDiffer);
    return same ? [] : [{ check, from, to: report.revision }];
  });
  return {
    changes,
    details: {
      report: input.report,
      ...(adopt ? { adopted: report.previous } : {}),
    },
  };
}

function correction(
  input: Extract<z.infer<typeof choice>, { operation: "restore" | "release" }>,
  entries: Approval[],
) {
  const found = [...acceptedChecks(entries).values()].filter(
    ({ check }) =>
      (input.all || check.frame === input.frame) &&
      (!input.device || check.device === input.device) &&
      Object.keys(filters).every((name) => {
        const key = name as keyof typeof filters;
        return !input[key] || check[key] === input[key];
      }),
  );
  if (!found.length) {
    throw new Error("Нет принятого макета с такими условиями.");
  }
  if (input.operation === "release") {
    return found.map(({ check, approval }) => ({
      check,
      from: approval.revision,
      to: undefined,
    }));
  }
  const changes = found.flatMap(({ check, approval, previous }) =>
    previous ? [{ check, from: approval.revision, to: previous }] : [],
  );
  if (!changes.length || (!input.all && changes.length !== found.length)) {
    throw new Error("У выбранного состояния нет прежней принятой версии.");
  }
  return changes;
}

export function prepareAcceptance(selected: Workspace, request: unknown) {
  const input = choice.parse(request);
  const { root, id, directory } = selected;
  const file = join(directory, acceptedLog);
  const path = relative(root, file).replaceAll("\\", "/");
  const seal = captureDesignBase(root, id, [file]);
  const before = existsSync(file) ? readFileSync(file, "utf8") : undefined;
  const entries = readAccepted(directory);
  const { changes, details } =
    input.operation === "accept"
      ? acceptance(selected, input, entries)
      : { changes: correction(input, entries), details: {} };
  const date = new Date();
  // Возврат сразу многих состояний может вести к разным прежним версиям.
  const additions = [...new Set(changes.map(({ to }) => to))].map(
    (revision): Approval => ({
      ...(revision ? { revision } : {}),
      owner: input.owner,
      reason: input.reason,
      date: [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0"),
      ].join("-"),
      ...(input.thread ? { thread: input.thread } : {}),
      ...details,
      scope: groupChecks(
        changes.filter(({ to }) => to === revision).map(({ check }) => check),
      ),
    }),
  );
  const updated = [...entries, ...additions];
  const next = additions.length
    ? JSON.stringify(updated, null, 2) + "\n"
    : (before ?? "");
  const missing = additions.flatMap(({ revision }) => {
    const archive = revision && "design/accepted/" + revision + ".br";
    return archive && !existsSync(join(directory, archive)) ? [revision] : [];
  });
  const files = [
    ...(additions.length ? [path] : []),
    ...missing.map((revision) =>
      path.replace(/\.json$/u, "/" + revision + ".br"),
    ),
  ];
  const payload = { path, operation: input.operation, hash: sha256(next) };
  const result = {
    expected: seal(payload),
    files,
    scope: changes.map(({ check, from, to }) => ({ ...check, from, to })),
    diff: before === next || !next ? "" : changesDiff(path, before, next),
  };
  function save(expected: string) {
    return withDesignWrite(
      root,
      id,
      payload,
      expected,
      (staging) => {
        const now = existsSync(file) ? readFileSync(file, "utf8") : undefined;
        if (now !== before) {
          throw new DesignWriteConflict();
        }
        if (additions.length) {
          // Сначала архив. Запись без архива нельзя проверить в чистом клоне.
          for (const revision of missing) {
            const archive = packRevision(root, id, revision);
            const destination = join(directory, archive.path);
            replace(staging, destination, archive.bytes);
          }
          replace(staging, file, next);
          const site = join(root, "dist/design", id);
          if (existsSync(join(site, "revisions.json"))) {
            replace(
              staging,
              join(site, acceptedResource),
              JSON.stringify(acceptedStates(updated)),
            );
          }
        }
        return { scope: result.scope, files };
      },
      [file],
    );
  }
  return { result, save };
}

function replace(staging: string, file: string, content: string | Buffer) {
  mkdirSync(dirname(file), { recursive: true });
  if (realpathSync(dirname(file)) !== dirname(file)) {
    throw new Error("Путь записи ведёт через ссылку: " + file);
  }
  const temporary = join(staging, "accepted");
  writeFileSync(temporary, content, { flag: "wx" });
  renameSync(temporary, file);
}

// Аргументы одной сверки. Списки режутся, чтобы уложиться в длину команды Windows.
function reviewArguments(app: string, revision: string, group: Scope) {
  const { frames, devices, full, ...conditions } = group;
  return Array.from({ length: Math.ceil(frames.length / 200) }, (_, index) => [
    "--app",
    app,
    "--strict",
    "--intent",
    "repair",
    "--previous",
    revision,
    ...frames
      .slice(index * 200, (index + 1) * 200)
      .map((frame) => "--frame=" + frame),
    ...devices.map((device) => "--device=" + device),
    ...Object.entries(conditions).map(([name, value]) => `--${name}=${value}`),
    ...(full ? ["--full"] : []),
  ]);
}

export function acceptedPlan(workspace: Workspace, changed?: string[]) {
  const { root, id, directory } = workspace;
  const site = join(root, "dist/design", id);
  if (!existsSync(join(site, "revisions.json"))) {
    throw new Error("Сначала выполните pnpm design:export --app " + id);
  }
  const { latest } = JSON.parse(
    readFileSync(sourceFile(site, "revisions.json"), "utf8"),
  );
  // Принятая версия может быть последней, а её папку могли очистить.
  restoreRevision(workspace, latest);
  const current = archivedCatalog(root, id, latest);
  const states = current.states.map(coverage);
  const known = new Set(states.map((state) => state.id));
  const checks = [...acceptedChecks(readAccepted(directory)).values()];
  const touched = changed?.length
    ? new Set(
        changedFrames(root, id, current.states, changed).map(
          (entry) => entry.id,
        ),
      )
    : known;
  const selected = checks.filter(({ check }) => touched.has(check.frame));
  const revisions = [
    ...new Set(selected.map(({ approval }) => approval.revision)),
  ];
  const pinned = new Set(checks.map(({ check }) => check.frame));
  return {
    latest: current.revision,
    accepted: checks.length,
    selected: selected.length,
    awaiting: states
      .filter(
        (state) => state.purpose !== "documentation" && !pinned.has(state.id),
      )
      .map((state) => state.id),
    removed: [...pinned].filter((frame) => !known.has(frame)),
    runs: revisions.flatMap((revision) =>
      groupChecks(
        selected
          .filter(({ approval }) => approval.revision === revision)
          .map(({ check }) => check),
      ).flatMap((group) =>
        reviewArguments(id, revision, group).map((args) => ({
          revision,
          args,
        })),
      ),
    ),
  };
}
