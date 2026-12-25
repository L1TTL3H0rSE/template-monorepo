import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  globSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { z } from "zod";

import { catalogStates } from "./catalog/states.ts";
import {
  frameId,
  validateCatalogLinks,
  type CatalogSection,
  type DesignScenario,
  type Viewports,
} from "./model.ts";
import { checkedProfiles } from "./profiles.ts";
import { checkTarget } from "./references.ts";
import { sourceFile } from "./resources.mts";
import { checkScenarios } from "./scenarios.ts";
import {
  migrationsSchema,
  readMigrations,
  stateConsumers,
  validateMigrations,
  type StateMigrations,
} from "./state-migrations.mts";
import { isArtifactHtmlPath } from "./urls.ts";
import { validSize } from "./viewports.ts";
import { componentsPath } from "./workspace-config.mts";

export const snapshotFile = "__design_snapshot.json";

export function sha256(data: string | Buffer) {
  return createHash("sha256").update(data).digest("hex");
}

// Решения относятся к готовой ревизии. Их запись не делает её устаревшей
// и не меняет страницу, на которой решение приняли.
export function isDecision(file: string) {
  return /[\\/]design[\\/](?:(?:reviews|accepted)\.json$|accepted(?:[\\/]|$))/u.test(
    file,
  );
}

export function worktreeId(root: string, app: string) {
  return sha256(JSON.stringify([realpathSync(root), app]));
}

export function workspaceProvenance(
  root: string,
  app: string,
  files?: Record<string, string>,
) {
  const local =
    app === "components"
      ? ["opendesign/prototypes/**/*"]
      : [
          "applications/" +
            app +
            "/{app,design,fixtures,screens,opendesign/prototypes}/**/*",
          "applications/" +
            app +
            "/{design.config.ts,navigation.ts,opendesign/publish.json}",
        ];
  const paths = globSync(
    [
      ...local,
      "design.workspace.json",
      componentsPath(root) + "/{src,design,scripts}/**/*",
      "packages/design-catalog/{src,runtime}/**/*",
      "opendesign/{design-system/**,publish.json}",
      "pnpm-lock.yaml",
    ],
    { cwd: root },
  )
    .map((name) => name.replaceAll("\\", "/"))
    .sort();
  const hash = createHash("sha256");
  const directories = new Set<string>();
  for (const file of paths) {
    const path = join(root, file);
    if (
      file
        .split("/")
        .some((part) => part.startsWith(".") || part === "node_modules") ||
      file.endsWith(".tmp") ||
      isDecision(file)
    ) {
      continue;
    }
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) {
      throw new Error("Ссылка в исходниках витрины: " + file);
    }
    if (!stat.isFile()) {
      continue;
    }
    const dir = dirname(path);
    if (!directories.has(dir)) {
      if (realpathSync.native(dir) !== dir) {
        throw new Error("Ссылка в каталоге витрины: " + dir);
      }
      directories.add(dir);
    }
    const digest = sha256(readFileSync(path));
    if (files) {
      files[file] = digest;
    }
    hash.update(JSON.stringify([file, digest]) + "\n");
  }
  let commit: string | undefined;
  try {
    commit = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: root,
      stdio: ["ignore", "pipe", "ignore"],
      encoding: "utf8",
      timeout: 3000,
    }).trim();
  } catch {
    // Потребитель может работать с распакованным шаблоном без .git.
  }
  return {
    source: hash.digest("hex"),
    commit,
    worktree: worktreeId(root, app),
  };
}

export function fileHashes(bundle: string) {
  const files: Record<string, string> = {};
  for (const path of globSync("**/*", { cwd: bundle })
    .map((file) => file.replaceAll("\\", "/"))
    .sort()) {
    if (statSync(join(bundle, path)).isFile()) {
      files[path] = sha256(readFileSync(sourceFile(bundle, path)));
    }
  }
  return files;
}

export function revisionId(files: Record<string, string>) {
  const hash = createHash("sha256");
  for (const name of Object.keys(files).sort()) {
    hash.update(JSON.stringify([name, files[name]]) + "\n");
  }
  return hash.digest("hex");
}

export function snapshotRevision(
  files: Record<string, string>,
  snapshotText: string,
) {
  return revisionId({ ...files, [snapshotFile]: sha256(snapshotText) });
}

export interface DesignSnapshot {
  schemaVersion: 1;
  app: string;
  provenance: { source: string; commit?: string };
  sections: CatalogSection[];
  viewports: Viewports;
  files: Record<string, string>;
  replay: string;
  scenarioIdsByFrame: Record<string, string[]>;
  migrations?: StateMigrations;
}

const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const strings = z.record(z.string(), z.string());
const item = z
  .object({
    purpose: z.literal("documentation").optional(),
    id: z.string(),
    title: z.string(),
    description: z.string(),
    width: z.number(),
    height: z.number(),
    frames: strings,
    artifacts: strings.optional(),
    controls: z.array(
      z.object({
        label: z.string(),
        options: z.array(z.object({ id: z.string(), label: z.string() })),
      }),
    ),
  })
  .passthrough();
const schema = z.object({
  schemaVersion: z.literal(1),
  app: z.string(),
  provenance: z.object({
    source: hash,
    commit: z
      .string()
      .regex(/^[a-f0-9]{40,64}$/u)
      .optional(),
  }),
  sections: z.array(
    z
      .object({ id: z.string(), title: z.string(), items: z.array(item) })
      .passthrough(),
  ),
  viewports: z.object({
    profiles: z.array(z.unknown()).transform(checkedProfiles).optional(),
    options: z
      .array(
        z
          .object({
            id: z.string(),
            label: z.string(),
            width: z.number(),
            height: z.number(),
            boundary: z.number().optional(),
          })
          .refine(validSize),
      )
      .min(1),
    compact: z.number().positive(),
    initial: z.string().optional(),
  }),
  files: z.record(z.string(), hash),
  replay: hash,
  scenarioIdsByFrame: z.record(z.string(), z.array(z.string())),
  migrations: migrationsSchema.optional(),
});
export function parseSnapshot(data: unknown, app: string): DesignSnapshot {
  const parsed = schema.safeParse(data);
  if (!parsed.success || parsed.data.app !== app) {
    throw new Error(
      "Неизвестный формат или чужая публикация OpenDesign: " + app,
    );
  }
  const snapshot: DesignSnapshot = parsed.data;
  for (const path of Object.keys(snapshot.files)) {
    if (
      path === snapshotFile ||
      path
        .split("/")
        .some((p) => !p || p.startsWith(".") || /[:\\%?#\p{Cc}]/u.test(p))
    ) {
      throw new Error("Недопустимый путь в публикации: " + path);
    }
  }
  for (const state of catalogStates(snapshot.sections)) {
    const id = frameId(state.file);
    if (id && !/^[a-z0-9-]+(?:\/[a-z0-9-]+)+\/[\w-]+$/u.test(id)) {
      throw new Error("Некорректный ID фрейма: " + id);
    }
    const key = state.values.join("/");
    const file = id ? state.artifact : state.file;
    if (
      file &&
      (!isArtifactHtmlPath(file) || !Object.hasOwn(snapshot.files, file))
    ) {
      throw new Error("Недоступный HTML в публикации: " + file);
    }
    for (const target of state.item.artifactTargets?.[key] ?? []) {
      checkTarget(target);
      if (!Object.hasOwn(snapshot.files, target.entry)) {
        throw new Error("Недоступный вариант в публикации: " + target.entry);
      }
    }
  }
  validateCatalogLinks(snapshot.sections);
  if (snapshot.migrations) {
    validateMigrations(
      snapshot.migrations,
      catalogStates(snapshot.sections),
      snapshot.scenarioIdsByFrame,
    );
  }
  return snapshot;
}

type Catalog = { sections: CatalogSection[]; viewports: Viewports };
type Scenarios = Record<string, DesignScenario[]>;

export function snapshotBundle(
  root: string,
  app: string,
  bundle: string,
  catalog: Catalog,
  published: Catalog,
  provenance: ReturnType<typeof workspaceProvenance>,
) {
  const { source, commit } = provenance;
  const byId = new Map(
    catalogStates(catalog.sections).map(({ file, item, values }) => [
      file,
      item.scenarios?.[values.join("/")],
    ]),
  );
  const scenarios: Scenarios = {};
  const scenarioIdsByFrame: Record<string, string[]> = {};
  for (const { file } of catalogStates(published.sections)) {
    const id = frameId(file);
    const flows = byId.get(file);
    if (id && flows?.length) {
      scenarios[id] = flows;
      scenarioIdsByFrame[id] = flows.map((flow) => flow.id);
    }
  }
  // Значения fill и тестовые ответы храним вне каталога статического хостинга.
  const text = JSON.stringify(scenarios);
  const replay = sha256(text);
  const snapshot: DesignSnapshot = {
    schemaVersion: 1,
    app,
    provenance: { source, commit },
    sections: published.sections,
    viewports: published.viewports,
    files: fileHashes(bundle),
    replay,
    scenarioIdsByFrame,
    migrations: readMigrations(root, app),
  };
  parseSnapshot(snapshot, app);
  if (snapshot.migrations) {
    const active = stateConsumers(
      root,
      app,
      Object.keys(snapshot.migrations.states),
      Object.keys(snapshot.files),
    );
    if (active.length) {
      throw new Error(
        "Остались ссылки на прежние состояния:\n" + active.join("\n"),
      );
    }
  }
  attachScenarios(structuredClone(published.sections), scenarios);
  const dir = replayDirectory(root, app);
  mkdirSync(dir, { recursive: true });
  if (realpathSync(dir) !== dir) {
    throw new Error("Путь к сценариям ведёт через ссылку");
  }
  const file = join(dir, replay + ".json");
  if (!existsSync(file)) {
    writeFileSync(file, text, { flag: "wx" });
  }
  if (readFileSync(sourceFile(dir, replay + ".json"), "utf8") !== text) {
    throw new Error("Повреждён архив сценариев " + replay);
  }
  writeFileSync(join(bundle, snapshotFile), JSON.stringify(snapshot), {
    flag: "wx",
  });
}

export function replayDirectory(root: string, app: string) {
  return join(root, "dist", "design-replay", app);
}
function attachScenarios(sections: CatalogSection[], scenarios: Scenarios) {
  for (const { file, item, values } of catalogStates(sections)) {
    const id = frameId(file);
    const steps = id && scenarios[id];
    if (steps) {
      item.scenarios ??= {};
      item.scenarios[values.join("/")] = checkScenarios(steps);
    }
  }
  validateCatalogLinks(sections);
}
// Опись тоже могла пострадать, поэтому она только уточняет причину отказа.
function damagedFiles(dir: string, app: string, files: Record<string, string>) {
  try {
    const text = readFileSync(sourceFile(dir, snapshotFile), "utf8");
    const expected = parseSnapshot(JSON.parse(text), app).files;
    return [...new Set([...Object.keys(expected), ...Object.keys(files)])]
      .filter((path) => path !== snapshotFile && expected[path] !== files[path])
      .sort()
      .map((path) =>
        !files[path]
          ? path + " (отсутствует)"
          : !expected[path]
            ? path + " (лишний)"
            : path,
      );
  } catch {
    return [];
  }
}
export function archivedCatalog(root: string, app: string, revision: string) {
  if (!hash.safeParse(revision).success) {
    throw new Error("Недопустимая ревизия");
  }
  const dir = join(root, "dist", "design", app, "rev", revision);
  if (realpathSync(dir) !== dir) {
    throw new Error("Архив ведёт через ссылку");
  }
  const files = fileHashes(dir);
  if (revisionId(files) !== revision) {
    throw new Error(
      ["Содержимое ревизии изменено: " + revision]
        .concat(damagedFiles(dir, app, files))
        .join("\n"),
    );
  }
  if (!Object.hasOwn(files, snapshotFile)) {
    const source = readFileSync(
      sourceFile(dir, "opendesign-build/catalog-data.js"),
      "utf8",
    );
    const assignment = /^window\.openDesignCatalog = (\{[\s\S]*\});\s*$/u.exec(
      source,
    );
    if (!assignment) {
      throw new Error("Не удалось прочитать опубликованный каталог");
    }
    const { sections, viewports } = JSON.parse(assignment[1]!) as Catalog;
    return {
      dir,
      revision,
      sections,
      viewports,
      files,
      states: catalogStates(sections),
      legacy: true,
    };
  }
  const text = readFileSync(sourceFile(dir, snapshotFile), "utf8");
  const snapshot = parseSnapshot(JSON.parse(text), app);
  if (snapshotRevision(snapshot.files, text) !== revision) {
    throw new Error("Контрольные суммы публикации не совпадают");
  }
  const { sections, viewports, provenance, replay } = snapshot;
  const replayDir = replayDirectory(root, app);
  const replayAvailable = existsSync(join(replayDir, replay + ".json"));
  if (replayAvailable) {
    const data = readFileSync(sourceFile(replayDir, replay + ".json"), "utf8");
    if (sha256(data) !== replay) {
      throw new Error("Повреждён архив сценариев " + revision);
    }
    attachScenarios(sections, JSON.parse(data));
  }
  return {
    dir,
    revision,
    sections,
    viewports,
    files,
    states: catalogStates(sections),
    legacy: false,
    provenance,
    replayAvailable,
    migrations: snapshot.migrations,
    scenarioIdsByFrame: snapshot.scenarioIdsByFrame,
  };
}
