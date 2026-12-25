import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseEnv } from "node:util";

import { z } from "zod";

import { anchor } from "./task-anchor.mts";
import {
  acceptedChecks,
  checkKey,
  readAccepted,
  restoreRevision,
} from "../accepted.mts";
import { boardPaths, taskSource } from "../catalog/board.ts";
import {
  catalogStates,
  stableStateId,
  type CatalogState,
} from "../catalog/states.ts";
import { taskThread } from "../catalog/threadTask.ts";
import { changedFrames } from "../cli/impact.mts";
import { htmlPreview } from "../cli/mcp-privacy.mts";
import { workspace } from "../cli/workspace.mts";
import { changesDiff } from "../designWrite.mts";
import { frameId } from "../model.ts";
import { selectProfile } from "../profiles.ts";
import { loadCatalog, projectView } from "../project-catalog.mts";
import { sourceFile } from "../resources.mts";
import {
  parseSnapshot,
  sha256,
  snapshotFile,
  snapshotRevision,
  workspaceProvenance,
} from "../snapshot.mts";
import { designEditorFileUrl } from "../urls.ts";
import { resolveSize, type Viewport } from "../viewports.ts";
import { checkTask, type TaskCheck } from "./task-check.mts";

const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const identifier = z.string().trim().min(1).max(128);
const goal = z
  .object({
    goal: z.string().trim().min(1).max(1200),
    direction: z.enum(["design", "repair", "adopt"]),
    frame: z.string().trim().min(1).max(512),
    device: identifier.optional(),
    profile: identifier.optional(),
    fixture: z.string().min(1).max(512).optional(),
    variant: identifier.optional(),
    element: identifier.optional(),
    scenario: identifier.optional(),
    through: z.number().int().positive().max(100).optional(),
    nuxt: z.boolean().optional(),
    feedback: z.string().max(3072).optional(),
    board: taskSource.optional(),
    thread: z
      .string()
      .regex(/^[\w-]{1,128}$/u)
      .optional(),
    revision: hash.optional(),
  })
  .strict();
export const taskRequest = z.discriminatedUnion("operation", [
  goal.extend({ operation: z.literal("start") }),
  z
    .object({ operation: z.literal("find"), feedback: z.string().max(3072) })
    .strict(),
  z
    .object({
      operation: z.literal("status"),
      task: hash,
      diff: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("check"),
      task: hash,
      report: z.union([hash, z.literal("auto")]).optional(),
    })
    .strict(),
]);
export type TaskGoal = z.infer<typeof goal> & { device: string };
export type TaskRequest = z.infer<typeof taskRequest>;
type Workspace = ReturnType<typeof workspace>;

const frameKey = (state: CatalogState) => frameId(state.file) ?? state.file;

function validateCard(
  input: TaskGoal,
  state: CatalogState,
  states: CatalogState[],
  selection: ReturnType<typeof anchor>,
  files?: Record<string, string>,
) {
  const card = input.board;
  if (!card) {
    return;
  }
  if (
    card.id !== stableStateId(state) ||
    input.feedback ||
    input.revision ||
    (card.side === "html" ? !selection.html : !selection.vue)
  ) {
    throw new Error("Карточка относится к другому состоянию или версии.");
  }
  if (files && card.id.startsWith("prototypes/")) {
    const path = selection.paths.html;
    if (!card.draftHash || !path || card.draftHash !== files[path]) {
      throw new Error(
        "Черновик изменился с момента добавления на доску. Проверьте текущий файл и добавьте его заново.",
      );
    }
  }
  if (card.via) {
    const { origin, scenario, through } = card.via;
    const step = boardPaths(origin, states)
      .find((path) => path.id === scenario)
      ?.steps.find((s) => s.through === through);
    if (
      !step ||
      step.id !== card.id ||
      (step.fixture && step.fixture !== input.fixture) ||
      (step.variant && step.variant !== input.variant)
    ) {
      throw new Error(
        "Сохранённый шаг сценария больше не ведёт на выбранный кадр.",
      );
    }
  }
}

export function taskRevisions(root: string, id: string) {
  const app = workspace(root, id);
  const site = join(app.root, "dist/design", app.id);
  if (!existsSync(join(site, "revisions.json"))) {
    return { latest: undefined, revisions: [] as string[] };
  }
  const result = z
    .object({ latest: hash, revisions: z.array(hash) })
    .parse(
      JSON.parse(readFileSync(sourceFile(site, "revisions.json"), "utf8")),
    );
  if (!result.revisions.includes(result.latest)) {
    throw new Error(
      "Список версий не содержит текущую ревизию. Повторите design:export.",
    );
  }
  return result;
}

function acceptedRevision(app: Workspace, input: TaskGoal, size: Viewport) {
  const { frame, profile, fixture, variant, scenario, through } = input;
  return acceptedChecks(readAccepted(app.directory)).get(
    checkKey({
      frame,
      device: size.width + "x" + size.height,
      profile,
      fixture,
      variant,
      scenario,
      through: through?.toString(),
    }),
  )?.approval.revision;
}

function referenceRevision(
  app: Workspace,
  input: TaskGoal,
  source: string,
  size: Viewport,
) {
  const site = join(app.root, "dist/design", app.id);
  // Исправление опирается на принятый макет, даже если вышла публикация новее.
  const chosen =
    input.revision ??
    (input.direction === "repair"
      ? acceptedRevision(app, input, size)
      : undefined);
  const revision = chosen ?? taskRevisions(app.root, app.id).latest;
  if (!revision) {
    return;
  }
  const path = "rev/" + revision + "/" + snapshotFile;
  if (!restoreRevision(app, revision) || !existsSync(join(site, path))) {
    if (chosen) {
      throw new Error(
        "Не найдена выбранная ревизия. Посмотрите доступные через design:task revisions.",
      );
    }
    return;
  }
  const text = readFileSync(sourceFile(site, path), "utf8");
  const snapshot = parseSnapshot(JSON.parse(text), app.id);
  if (snapshotRevision(snapshot.files, text) !== revision) {
    throw new Error("Снимок источников не соответствует выбранной ревизии.");
  }
  if (!chosen && snapshot.provenance.source !== source) {
    return;
  }
  if (
    !catalogStates(snapshot.sections).some(
      (state) => frameKey(state) === input.frame,
    )
  ) {
    if (chosen) {
      throw new Error("Состояния нет в выбранной ревизии.");
    }
    return;
  }
  return revision;
}

function prepare(
  app: Workspace,
  fields: z.infer<typeof goal>,
  states: CatalogState[],
  viewports: Parameters<typeof resolveSize>[0],
  base: ReturnType<typeof workspaceProvenance>,
  files: Record<string, string>,
) {
  const profile = selectProfile(viewports, fields.profile);
  const input: TaskGoal = {
    ...fields,
    device: fields.device ?? profile?.device ?? "desktop",
  };
  const state = states.find(
    (entry) =>
      stableStateId(entry) === input.frame || frameKey(entry) === input.frame,
  );
  const viewport = resolveSize(viewports, input.device);
  if (!state || !viewport) {
    throw new Error("Укажите состояние и размер из витрины приложения.");
  }
  const linked = input.feedback
    ? taskThread(input.feedback, app.id)
    : undefined;
  if (
    linked &&
    Object.entries(linked.scene).some(
      ([key, value]) => input[key as keyof TaskGoal] !== value,
    )
  ) {
    throw new Error("Для задачи откройте исходную сцену замечания.");
  }
  // В ссылке используется устойчивый ID. Для ограничений на запись и
  // проверки исходников фиксируем, какой именно файл был выбран при старте.
  input.frame = frameKey(state);
  const flow = state.item.scenarios?.[state.values.join("/")]?.find(
    (s) => s.id === input.scenario,
  );
  input.fixture ??= profile?.fixture ?? flow?.fixture;
  const selection = anchor(app, state, input, files);
  validateCard(input, state, states, selection, files);
  const revision =
    linked?.revision ?? referenceRevision(app, input, base.source, viewport);
  // Карточка доски уже указывает на текущий Vue. Во всех остальных случаях
  // последняя публикация не означает, что её реализацию кто-то согласовал.
  const explicit = !!linked || !!input.revision || !!input.board;
  if (
    input.direction === "adopt" &&
    (!selection.vue || !revision || !explicit)
  ) {
    throw new Error(
      "Для переноса нужен Vue-фрейм в явно выбранной версии. Сохраните её через design:export и передайте --revision из design:task revisions.",
    );
  }
  if (linked && input.revision && input.revision !== revision) {
    throw new Error("Задача относится к другой ревизии треда.");
  }
  const snapshots: Record<string, string> = {};
  for (const path of Object.values(selection.paths)) {
    if (!path) {
      continue;
    }
    const text = readFileSync(sourceFile(app.root, path), "utf8");
    if (sha256(text) !== files[path]) {
      throw new Error("Исходник изменился во время подготовки задачи.");
    }
    if (
      text.length <= 128_000 &&
      (!/\.(?:html|vue)$/u.test(path) || !htmlPreview(text).unavailable)
    ) {
      snapshots[path] = text;
    }
  }
  return {
    schemaVersion: 1,
    startedAt: new Date().toISOString(),
    app: app.id,
    stableId: stableStateId(state),
    input,
    selection,
    base: { ...base, revision },
    viewport,
    profile,
    files,
    snapshots,
  };
}
export type Task = ReturnType<typeof prepare> & { initialImpact?: string[] };

// Подробности и исходные тексты хранятся только в локальном кеше, вне каталога публикации.
function directory(app: Workspace, create: boolean) {
  let path = app.root;
  for (const segment of [".cache", "opendesign", "tasks", app.id]) {
    path = join(path, segment);
    if (create && !existsSync(path)) {
      mkdirSync(path, { recursive: true });
    }
    if (!existsSync(path) || realpathSync(path) !== path) {
      throw new Error("Нет локальной папки задач этого приложения.");
    }
  }
  return path;
}
function write(path: string, text: string) {
  const tmp = path + "." + randomUUID() + ".tmp";
  writeFileSync(tmp, text, { flag: "wx" });
  try {
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}

function read(dir: string, id: string) {
  if (!existsSync(join(dir, id + ".json"))) {
    throw new Error("Задача не найдена в рабочей копии этого приложения.");
  }
  const text = readFileSync(sourceFile(dir, id + ".json"), "utf8");
  if (sha256(text) !== id) {
    throw new Error("Исходная задача изменена.");
  }
  return JSON.parse(text) as Task;
}

function link(input: TaskGoal, base?: string, frame = input.frame) {
  const params = new URLSearchParams({
    frame,
    device: input.device,
  });
  for (const prop of [
    "profile",
    "fixture",
    "variant",
    "element",
    "thread",
    "scenario",
    "through",
  ] as const) {
    const value = input[prop];
    if (value !== undefined) {
      params.set(prop, String(value));
    }
  }
  if (input.board) {
    params.set("side", input.board.side);
  }
  if (input.nuxt) {
    params.set("runtime", "nuxt");
  }
  if (input.revision && input.direction !== "adopt") {
    params.set("reference", input.revision);
  }
  if (!base) {
    return "#" + params;
  }
  const url = new URL(base);
  url.search = "";
  url.hash = params.toString();
  return url.href;
}

export async function designTask(
  root: string,
  id: string,
  raw: unknown,
  signal: AbortSignal,
  base?: string,
) {
  const started = Date.now();
  const action = taskRequest.parse(raw);
  const app = workspace(root, id);
  const dir = directory(app, action.operation === "start");
  const index = (feedback: string) =>
    sha256(taskThread(feedback, id).url) + ".thread";
  if (
    action.operation === "find" &&
    !existsSync(join(dir, index(action.feedback)))
  ) {
    throw new Error("Для этого замечания ещё нет задачи в рабочей копии.");
  }
  const request =
    action.operation === "find"
      ? {
          operation: "status" as const,
          task: hash.parse(
            readFileSync(sourceFile(dir, index(action.feedback)), "utf8"),
          ),
          diff: true,
        }
      : action;
  if (request.operation === "start" || request.operation === "check") {
    // Не закрепляем за задачей или отчётом частично обновлённые стили Vite.
    const lock = join(app.root, ".cache/design-system.lock");
    while (existsSync(lock)) {
      if (Date.now() - started > 30_000) {
        throw new Error(
          "Ещё идёт design:prepare. Дождитесь окончания генерации стилей.",
        );
      }
      await delay(100, undefined, { signal });
    }
  }
  const files: Record<string, string> = {};
  const current = workspaceProvenance(app.root, id, files);
  const project = loadCatalog(app.root, id);
  const { catalog } = project;
  const states = catalogStates(projectView(project).sections);
  const task: Task =
    request.operation === "start"
      ? prepare(
          app,
          goal.strip().parse(request),
          states,
          catalog.viewports,
          current,
          files,
        )
      : read(dir, request.task);
  if (
    task.schemaVersion !== 1 ||
    (action.operation === "find" && task.input.feedback !== action.feedback) ||
    task.app !== id ||
    task.base.worktree !== current.worktree
  ) {
    throw new Error("Задача принадлежит другой рабочей копии или приложению.");
  }
  const { input, selection } = task;
  const changed = [
    ...new Set([...Object.keys(files), ...Object.keys(task.files)]),
  ].filter((file) => files[file] !== task.files[file]);
  const active = states.find(
    (state) =>
      frameKey(state) === input.frame &&
      (!task.stableId || stableStateId(state) === task.stableId),
  );
  const seeds = [selection.paths.implementation, selection.paths.html].filter(
    (v): v is string => !!v,
  );
  const impact = changedFrames(app.root, id, states, [
    ...new Set([...seeds, ...changed]),
  ]);
  const affected = impact.map((entry) => entry.id);
  if (request.operation === "start") {
    task.initialImpact = affected;
  }
  const text = JSON.stringify(task);
  const key = request.operation === "start" ? sha256(text) : request.task;
  const known = new Set(task.initialImpact ?? affected);
  const focused = impact.find((entry) => entry.id === input.frame);
  const touched = (side: string) =>
    !!focused?.causes.some(
      (c) => c.side === side && changed.includes(c.path[0]!),
    );
  let invalid: string | undefined;
  let related = selection;
  if (active && request.operation !== "start") {
    try {
      const currentProfile = selectProfile(catalog.viewports, input.profile);
      const size = resolveSize(catalog.viewports, input.device);
      if (
        size?.width !== task.viewport.width ||
        size.height !== task.viewport.height ||
        JSON.stringify(currentProfile) !== JSON.stringify(task.profile)
      ) {
        throw new Error(
          "Профиль или размер кадра изменился. Подготовьте новую задачу.",
        );
      }
      related = anchor(app, active, input, files);
      validateCard(input, active, states, related);
    } catch (reason) {
      invalid = reason instanceof Error ? reason.message : String(reason);
    }
  }
  const referenceChanged =
    selection.html !== related.html ||
    touched("html") ||
    !!(selection.paths.html && changed.includes(selection.paths.html));
  const relevant = new Set(
    impact.flatMap((entry) => entry.causes.map((c) => c.path[0]!)),
  );
  const changes = changed.filter(
    (path) => relevant.has(path) || Object.hasOwn(task.snapshots, path),
  );
  const patches =
    request.operation === "status" && request.diff
      ? changes.flatMap((path) => {
          const original = task.snapshots[path];
          if (original === undefined || !files[path]) {
            return [];
          }
          const incoming = readFileSync(sourceFile(app.root, path), "utf8");
          if (
            /\.(?:html|vue)$/u.test(path) &&
            htmlPreview(incoming).unavailable
          ) {
            return [];
          }
          if (sha256(incoming) !== files[path]) {
            throw new Error("Повторите просмотр изменений.");
          }
          const diff = changesDiff(path, original, incoming);
          return [
            {
              path,
              diff: diff.slice(0, 32000),
              truncated: diff.length > 32000,
            },
          ];
        })
      : undefined;
  const evidenceFile = key + ".check.json";
  const evidencePath = join(dir, evidenceFile);
  const decisions = join(app.directory, "design/reviews.json");
  const decisionHash = existsSync(decisions)
    ? sha256(readFileSync(sourceFile(app.directory, "design/reviews.json")))
    : undefined;
  let evidence: TaskCheck | undefined = existsSync(evidencePath)
    ? JSON.parse(readFileSync(sourceFile(dir, evidenceFile), "utf8"))
    : undefined;
  const vueChanged =
    touched("vue") ||
    [selection.paths.implementation, selection.paths.frame].some(
      (file) => file && changed.includes(file),
    );
  const blocked =
    invalid ??
    (!active
      ? "Выбранное состояние удалено или переназначено."
      : input.direction === "repair" && referenceChanged
        ? "В режиме исправления изменён HTML-эталон."
        : input.direction === "adopt" && vueChanged
          ? "Изменилась принятая реализация Vue. Для изменения обеих сторон выберите задачу «Изменить макет и Vue»."
          : undefined);
  if (request.operation === "check") {
    if (blocked) {
      throw new Error(blocked);
    }
    evidence = await checkTask(
      app.root,
      task,
      current,
      decisionHash,
      request.report,
      base,
      signal,
      started,
    );
    if (workspaceProvenance(app.root, id).source !== current.source) {
      throw new Error(
        "Исходники изменились во время проверки. Запустите её ещё раз.",
      );
    }
    signal.throwIfAborted();
    write(evidencePath, JSON.stringify(evidence));
  }
  if (request.operation === "start") {
    signal.throwIfAborted();
    write(join(dir, key + ".json"), text);
    if (input.feedback) {
      write(join(dir, index(input.feedback)), key);
    }
  }
  const stale =
    evidence &&
    (evidence.source !== current.source ||
      evidence.commit !== current.commit ||
      evidence.decisions !== decisionHash);
  const support = [
    related.paths.descriptor,
    related.paths.fixture,
    related.paths.frame,
  ].filter((file): file is string => !!file && changes.includes(file));
  const implementation = {
    stage: "vue",
    status: !related.vue ? "missing" : vueChanged ? "changed" : "unchanged",
  } as const;
  const reference = {
    stage: "html",
    status: !related.html
      ? "missing"
      : referenceChanged
        ? "changed"
        : "unchanged",
  } as const;
  const plan = [
    ...(input.direction === "adopt"
      ? [implementation, reference]
      : [reference, implementation]),
    { stage: "support", status: support.length ? "changed" : "unchanged" },
    {
      stage: "verification",
      status: blocked
        ? "blocked"
        : stale
          ? "stale"
          : !evidence
            ? "not-run"
            : !evidence.passed
              ? "failed"
              : evidence.verified
                ? "verified"
                : "isolated",
    },
  ] as const;
  const env = related.html?.startsWith("design-system/")
    ? workspace(app.root, "components").env
    : app.env;
  const editor = existsSync(env)
    ? parseEnv(readFileSync(env, "utf8")).NUXT_PUBLIC_OPENDESIGN_PROJECT_URL
    : undefined;
  return {
    task: key,
    startedAt: task.startedAt,
    app: id,
    input,
    selection,
    viewport: task.viewport,
    profile: task.profile,
    base: task.base,
    reference:
      task.base.revision && input.direction !== "design"
        ? {
            side: input.direction === "adopt" ? "vue" : "html",
            revision: task.base.revision,
            review:
              "--strict --intent " +
              input.direction +
              " --previous " +
              task.base.revision,
          }
        : undefined,
    current,
    url: link(input, base, active ? task.stableId : input.frame),
    editor:
      !blocked && related.html
        ? designEditorFileUrl(editor, related.html)
        : undefined,
    changed: changes,
    otherChanges: changed.length - changes.length,
    patches,
    referenceChanged,
    vueChanged,
    affected,
    added: affected.filter((frame) => !known.has(frame)),
    updated: related,
    support,
    plan,
    expanded: !!impact[0]?.expanded,
    blocked,
    check: stale ? undefined : evidence,
    stale: !!stale,
    command: "pnpm design:task status --app " + id + " --task " + key,
  };
}
export type TaskResult = Awaited<ReturnType<typeof designTask>>;
