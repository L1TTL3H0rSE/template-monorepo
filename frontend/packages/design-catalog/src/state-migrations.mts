import { existsSync, globSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import { stableStateId, type CatalogState } from "./catalog/states.ts";
import { frameId } from "./model.ts";
import { componentsPath } from "./workspace-config.mts";

const state = z.string().regex(/^[a-z0-9-]+(?:\/[a-z0-9-]+)+\/[\w-]+$/u);
const scenario = z.string().regex(/^[\w-]+$/u);
const transition = z.strictObject({
  reason: z.string().trim().min(1).max(500),
  targets: z.array(state),
  scenarios: z
    .record(scenario, z.strictObject({ frame: state, id: scenario }).nullable())
    .optional(),
});
export const migrationsSchema = z.strictObject({
  version: z.literal(1),
  previous: z.string().regex(/^[a-f0-9]{64}$/u),
  states: z
    .record(state, transition)
    .refine((value) => Object.keys(value).length > 0),
});
export type StateMigrations = z.infer<typeof migrationsSchema>;

export function readMigrations(root: string, app: string) {
  const folder =
    app === "components" ? componentsPath(root) : "applications/" + app;
  const file = join(root, folder, "design/migrations.json");
  if (!existsSync(file)) {
    return;
  }
  if (realpathSync(file) !== file) {
    throw new Error("Путь к миграциям ведёт через ссылку: " + file);
  }
  const parsed = migrationsSchema.safeParse(
    JSON.parse(readFileSync(file, "utf8")),
  );
  if (!parsed.success) {
    throw new Error(
      "Некорректный design/migrations.json: " + parsed.error.message,
    );
  }
  return parsed.data;
}

function index(states: CatalogState[]) {
  const ids = new Map<string, string>();
  for (const entry of states) {
    const key = stableStateId(entry);
    if (ids.has(key)) {
      throw new Error("Повторный ID состояния: " + key);
    }
    ids.set(key, frameId(entry.file) ?? entry.file);
  }
  return ids;
}

export function validateMigrations(
  changes: StateMigrations,
  active: CatalogState[],
  scenarioIds: Record<string, string[]>,
) {
  const targets = index(active);
  for (const [source, change] of Object.entries(changes.states)) {
    if (targets.has(source)) {
      throw new Error("Состояние ещё опубликовано: " + source);
    }
    if (new Set(change.targets).size !== change.targets.length) {
      throw new Error("Повторная цель переноса: " + source);
    }
    for (const target of change.targets) {
      if (!targets.has(target)) {
        throw new Error(
          "Не опубликовано новое состояние " + source + " → " + target,
        );
      }
    }
    for (const [id, destination] of Object.entries(change.scenarios ?? {})) {
      if (
        destination &&
        (!change.targets.includes(destination.frame) ||
          !scenarioIds[destination.frame]?.includes(destination.id))
      ) {
        throw new Error(
          "Не найден сценарий " +
            source +
            "/" +
            id +
            " → " +
            destination.frame +
            "/" +
            destination.id,
        );
      }
    }
  }
}

// Динамические переходы проверяет validateCatalogLinks. Здесь видны статические
// ссылки приложения и макетов, которые не попадают в дескрипторы.
export function stateConsumers(
  root: string,
  app: string,
  ids: string[],
  files: string[],
) {
  if (!ids.length) {
    return [];
  }
  const library = componentsPath(root);
  const folder = app === "components" ? library : "applications/" + app;
  const project = app === "components" ? "opendesign" : folder + "/opendesign";
  const candidates = globSync(
    [
      library + "/{src,design/frames}/**/*.{vue,ts,mts,js,json}",
      folder +
        "/{app,screens,fixtures,design/frames,design/fixtures}/**/*.{vue,ts,mts,js,json}",
      folder + "/{design.config.ts,navigation.ts}",
      project + "/publish.json",
    ],
    { cwd: root },
  );
  const pages = files
    .filter(
      (file) =>
        file.startsWith("prototypes/") && /\.(?:html|js|json)$/u.test(file),
    )
    .map((file) => project + "/" + file);
  const missing = new Set(ids);
  const consumers = new Set<string>();
  for (const file of new Set([...candidates, ...pages])) {
    const path = join(root, file);
    if (realpathSync(path) !== path) {
      throw new Error("Ссылка в исходниках витрины: " + path);
    }
    const lines = readFileSync(path, "utf8").split(/\r?\n/u);
    for (const [i, line] of lines.entries()) {
      if (/^\s*(?:\/\/|\/\*|\*|<!--)/u.test(line)) {
        continue;
      }
      const links = line.matchAll(
        /["'\x60]([\w/-]+(?:\.html)?)["'\x60]|[#?&]frame=([\w/%-]+)/gu,
      );
      for (const match of links) {
        const literal = match[1];
        if (
          !literal &&
          /\/rev\/[a-f0-9]{64}\/[^"'\x60\s]*$/u.test(line.slice(0, match.index))
        ) {
          continue;
        }
        const id = literal
          ? (frameId(literal) ?? literal)
          : new URLSearchParams("frame=" + match[2]).get("frame")!;
        if (missing.has(id)) {
          consumers.add(
            id + " ← " + file.replaceAll("\\", "/") + ":" + (i + 1),
          );
        }
      }
    }
  }
  return [...consumers].sort();
}

interface ArchivedStates {
  revision: string;
  states: CatalogState[];
  migrations?: StateMigrations;
  scenarioIdsByFrame?: Record<string, string[]>;
}

export function stateChanges(
  current: ArchivedStates,
  previous?: ArchivedStates,
) {
  const before = index(previous?.states ?? []);
  const after = index(current.states);
  const removed: string[] = [];
  const retired: StateMigrations["states"] = {};
  const issues: string[] = [];
  const previousIds = new Map<string, string>();
  const changes =
    current.migrations?.previous === previous?.revision
      ? current.migrations?.states
      : undefined;
  for (const [key, id] of before) {
    const active = after.get(key);
    if (active) {
      previousIds.set(active, id);
    } else if (!changes?.[key]) {
      removed.push(key);
    }
  }
  for (const [source, change] of Object.entries(changes ?? {})) {
    const old = before.get(source);
    if (!old) {
      issues.push("Нет исходного состояния в указанной ревизии: " + source);
      continue;
    }
    const scenarios = previous?.scenarioIdsByFrame?.[old] ?? [];
    for (const id of scenarios) {
      if (!Object.hasOwn(change.scenarios ?? {}, id)) {
        issues.push("Не указана судьба сценария " + source + "/" + id);
      }
    }
    for (const id of Object.keys(change.scenarios ?? {})) {
      if (!scenarios.includes(id)) {
        issues.push("Нет исходного сценария " + source + "/" + id);
      }
    }
    for (const target of change.targets) {
      if (before.has(target)) {
        continue;
      }
      const next = after.get(target)!;
      if (previousIds.has(next)) {
        issues.push(
          "Несколько прежних состояний претендуют на один эталон " + target,
        );
      } else {
        previousIds.set(next, old);
      }
    }
    retired[source] = change;
  }
  return { removed, retired, issues, previousIds };
}
