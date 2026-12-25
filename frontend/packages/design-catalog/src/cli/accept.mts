import { spawn } from "node:child_process";
import { once } from "node:events";
import { text as readText } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { acceptedPlan, prepareAcceptance } from "./acceptance.mts";
import { workspace } from "./workspace.mts";

const usage =
  "Укажите design:accept --report <ID> --frame <ID> --owner <кто> --reason <почему>, restore, release, status или check.";

async function check(app: string, plan: ReturnType<typeof acceptedPlan>) {
  const runs = [];
  for (const { revision, args } of plan.runs) {
    const child = spawn(
      process.execPath,
      [fileURLToPath(new URL("review.mts", import.meta.url)), ...args],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    const [output, [code]] = await Promise.all([
      readText(child.stdout),
      once(child, "close"),
    ]);
    if (code !== 0) {
      process.exitCode = 1;
    }
    // Без отчёта причина уже напечатана самой сверкой в stderr.
    runs.push({ revision, passed: code === 0, ...JSON.parse(output || "{}") });
  }
  if (plan.removed.length) {
    process.exitCode = 1;
    console.error(
      "Принятых состояний нет в витрине: " +
        plan.removed.join(", ") +
        ". Верните их или снимите закрепление командой pnpm design:accept release --app " +
        app +
        " --frame <ID> --owner <кто> --reason <почему>.",
    );
  }
  return runs;
}

try {
  const text = { type: "string" } as const;
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      app: text,
      report: text,
      frame: text,
      group: text,
      all: { type: "boolean" },
      device: text,
      profile: text,
      fixture: text,
      scenario: text,
      through: text,
      variant: text,
      area: text,
      owner: text,
      reason: text,
      thread: text,
      changed: { type: "string", multiple: true },
      expected: text,
      "dry-run": { type: "boolean" },
    },
  });
  const { app, changed, expected, "dry-run": dry, ...request } = values;
  const operation = positionals[0] ?? "accept";
  if (
    positionals.length > 1 ||
    !["accept", "restore", "release", "status", "check"].includes(operation)
  ) {
    throw new Error(usage);
  }
  const selected = workspace(
    fileURLToPath(new URL("../../../../", import.meta.url)),
    app,
  );
  let result: unknown;
  if (operation === "status" || operation === "check") {
    const plan = acceptedPlan(selected, changed);
    const { runs, ...summary } = plan;
    result = {
      app: selected.id,
      ...summary,
      runs:
        operation === "check"
          ? await check(selected.id, plan)
          : runs.map(({ revision, args }) => ({
              revision,
              command: "pnpm design:review " + args.join(" "),
            })),
    };
  } else {
    const task = prepareAcceptance(selected, { operation, ...request });
    result = dry ? task.result : task.save(expected ?? task.result.expected);
  }
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
