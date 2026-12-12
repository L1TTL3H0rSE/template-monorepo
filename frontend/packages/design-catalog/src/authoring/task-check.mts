import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

import type { Task } from "./task.mts";
import type { AuditSelection } from "../accessibility.mts";
import { requestDesignAudit } from "../auditRequest.ts";
import { taskThread } from "../catalog/threadTask.ts";
import { readReview, recentReports } from "../cli/read-review.mts";
import { workspace } from "../cli/workspace.mts";
import { sourceFile } from "../resources.mts";
import type { workspaceProvenance } from "../snapshot.mts";

type Version = ReturnType<typeof workspaceProvenance>;

function review(
  root: string,
  task: Task,
  current: Version,
  requested: string,
  decisions?: string,
) {
  const { input, app, viewport } = task;
  const pinned =
    input.direction !== "design" || input.revision || input.feedback;
  const automatic = requested === "auto";
  const reports = automatic ? recentReports(root, app) : [{ id: requested }];
  for (const { id: hash } of reports) {
    const result = readReview(root, app, hash);
    if (
      result.intent !== input.direction ||
      result.provenance?.source !== current.source ||
      (pinned &&
        (!task.base.revision || result.previous !== task.base.revision))
    ) {
      if (automatic) {
        continue;
      }
      throw new Error(
        "Проверьте направление, исходники и базовую ревизию отчёта.",
      );
    }
    const row = result.rows.find(
      ({ entry, viewport: size, selection }) =>
        entry.id === input.frame &&
        size.width === viewport.width &&
        size.height === viewport.height &&
        selection.profile === input.profile &&
        selection.fixture === input.fixture &&
        selection.variant === input.variant &&
        selection.scenario === input.scenario &&
        selection.through === input.through?.toString() &&
        !selection.area &&
        !selection.full,
    );
    if (!row) {
      if (automatic) {
        continue;
      }
      throw new Error(
        "В отчёте нет этой пары в выбранном размере, варианте и сценарии.",
      );
    }
    // Первая подходящая строка окончательна. Если в ней ошибка или устарело
    // решение, поиск старого успешного результата дал бы ложное подтверждение.
    const { directory } = workspace(root, app);
    const decision =
      decisions &&
      JSON.parse(
        readFileSync(sourceFile(directory, "design/reviews.json"), "utf8"),
      )[row.key];
    if (!isDeepStrictEqual(row.decision, decision)) {
      throw new Error("Решение по этой паре изменилось. Обновите отчёт.");
    }
    const passed =
      row.verdict.verified &&
      !row.verdict.strictFailure &&
      row.verdict.reference ===
        { design: "current", repair: "previous", adopt: "previous-vue" }[
          input.direction
        ];
    return {
      kind: "review" as const,
      report: hash,
      row: row.key,
      revision: result.revision,
      previous: result.previous,
      status: row.status,
      reference: row.verdict.reference,
      scenario: row.verdict.scenario,
      visual: row.verdict.visual,
      passed,
      verified: passed,
    };
  }
  throw new Error(
    "Среди 30 последних отчётов нет этой задачи. Запустите design:review для текущей версии или укажите ID отчёта.",
  );
}

async function audit(
  task: Task,
  base: string | undefined,
  signal: AbortSignal,
) {
  if (!base) {
    throw new Error(
      "Запустите локальную dev-витрину или укажите --report <ID>.",
    );
  }
  const { input, selection } = task;
  const pin = input.feedback ? taskThread(input.feedback, task.app) : undefined;
  const sides: AuditSelection["side"][] = [];
  if (selection.vue) {
    sides.push("vue");
  }
  if (selection.html) {
    sides.push("html");
  }
  if (input.nuxt) {
    sides.push("nuxt");
  }
  const checks = [];
  for (const side of sides) {
    const { device, profile, fixture, variant, scenario, through } = input;
    const result = await requestDesignAudit(
      base,
      {
        id: input.frame,
        side,
        device,
        profile,
        fixture,
        variant,
        scenario,
        through,
        element: pin?.side === side ? pin.scene.element : undefined,
      },
      signal,
    );
    const { checkpoint, scenarioResult } = result;
    if (
      result.side !== side ||
      result.profile !== profile ||
      (result.device !== undefined && result.device !== device) ||
      result.mode !== "isolated" ||
      result.id !== (checkpoint?.id ?? input.frame) ||
      result.fixture !== (checkpoint?.fixture ?? fixture) ||
      (checkpoint &&
        (side !== "html" ||
          !scenario ||
          !!scenarioResult ||
          (through && checkpoint.through !== through))) ||
      (!checkpoint && scenarioResult?.id !== scenario)
    ) {
      throw new Error("Витрина вернула проверку другого состояния.");
    }
    // Снимки, содержимое полей и журнал событий остаются в изолированном запуске.
    checks.push({
      side,
      issues: result.violations.map((v) => v.rule),
      step: scenarioResult?.results.at(-1)?.step ?? checkpoint?.through,
      scenario: scenarioResult?.kind,
      checkpoint: checkpoint?.id,
      observedFrame: result.observedFrame,
      marker: result.marker,
      passed: !result.violations.length && scenarioResult?.passed !== false,
    });
  }
  return {
    kind: "audit" as const,
    pin: pin
      ? (checks.find((c) => c.side === pin.side)?.marker ??
        ("unavailable" as const))
      : undefined,
    checks,
    verified: false,
    passed: checks.length > 0 && checks.every((c) => c.passed),
  };
}

export async function checkTask(
  root: string,
  task: Task,
  current: Version,
  decisions: string | undefined,
  report: string | undefined,
  base: string | undefined,
  signal: AbortSignal,
  started: number,
) {
  const result = report
    ? review(root, task, current, report, decisions)
    : await audit(task, base, signal);
  return {
    ...result,
    checkedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    source: current.source,
    commit: current.commit,
    decisions,
  };
}
export type TaskCheck = Awaited<ReturnType<typeof checkTask>>;
