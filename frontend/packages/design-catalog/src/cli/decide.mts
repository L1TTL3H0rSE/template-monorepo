import { parseArgs } from "node:util";

import { prepareReviewDecision } from "./decisions.mts";
import { workspace } from "./workspace.mts";

try {
  const text = { type: "string" } as const;
  const { values } = parseArgs({
    options: {
      app: text,
      report: text,
      frame: text,
      group: text,
      device: text,
      decision: text,
      thread: text,
      reason: text,
      owner: text,
      expected: text,
      "dry-run": { type: "boolean" },
    },
  });
  const { app, expected, "dry-run": dry, ...request } = values;
  const selection = workspace(process.cwd(), app);
  const task = prepareReviewDecision(selection, request);
  console.log(
    JSON.stringify(
      dry ? task.result : task.save(expected ?? task.result.expected),
      null,
      2,
    ),
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
