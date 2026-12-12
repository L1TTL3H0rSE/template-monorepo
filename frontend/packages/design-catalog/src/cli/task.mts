import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { prepareDesign } from "./prepare.mts";
import { resolveShowcase } from "./showcase.mts";
import { workspace } from "./workspace.mts";
import { designTask, taskRevisions } from "../authoring/task.mts";
import { taskThread } from "../catalog/threadTask.ts";

const text = { type: "string" } as const;
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    app: text,
    task: text,
    report: text,
    goal: text,
    direction: text,
    frame: text,
    device: text,
    profile: text,
    fixture: text,
    variant: text,
    scenario: text,
    through: text,
    element: text,
    revision: text,
    thread: text,
    feedback: text,
    nuxt: { type: "boolean" },
    diff: { type: "boolean" },
  },
});
if (
  positionals.length !== 1 ||
  !["start", "status", "check", "revisions"].includes(positionals[0]!)
) {
  throw new Error(
    "Укажите design:task start --frame <ID> --goal <цель> [--revision <SHA>], revisions, status или check --task <ID>.",
  );
}
const { app, through, ...options } = values;
const { root, id } = workspace(
  fileURLToPath(new URL("../../../../", import.meta.url)),
  app,
);
if (positionals[0] === "revisions") {
  console.log(JSON.stringify(taskRevisions(root, id), null, 2));
} else {
  const signal = AbortSignal.timeout(140_000);
  if (positionals[0] === "start") {
    // У CLI нет события первого открытия Vite. После смены ветки производные
    // стили должны попасть в базу задачи до того, как агент получит её ID.
    await prepareDesign(root, id);
    signal.throwIfAborted();
  }
  const server = await resolveShowcase(root, id, signal);
  const result = await designTask(
    root,
    id,
    {
      operation:
        positionals[0] === "status" && options.feedback
          ? "find"
          : positionals[0],
      ...(positionals[0] === "start" && options.feedback
        ? taskThread(options.feedback, id).scene
        : {}),
      ...(positionals[0] === "start" ? { direction: "design" } : {}),
      ...options,
      ...(through === undefined ? {} : { through: Number(through) }),
    },
    signal,
    server?.revision ? undefined : server?.base,
  );
  console.log(JSON.stringify(result, null, 2));
  if (positionals[0] === "check" && !result.check?.passed) {
    process.exitCode = 1;
  }
}
