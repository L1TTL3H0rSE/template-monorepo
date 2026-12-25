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

import { readReview } from "./read-review.mts";
import type { ReviewRow } from "./review-report.mts";
import type { Workspace } from "./workspace.mts";
import {
  captureDesignBase,
  changesDiff,
  DesignWriteConflict,
  withDesignWrite,
} from "../designWrite.mts";
import { sourceFile } from "../resources.mts";
import { sha256, workspaceProvenance } from "../snapshot.mts";

const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const line = z
  .string()
  .trim()
  .min(1)
  .max(1500)
  .regex(/^[^\p{Cc}]+$/u);
const thread = z.string().regex(/^[\w-]{1,128}$/u);
const actions = {
  accept: "Принято",
  repair: "Исправить",
  exception: "Исключение",
} as const;
const record = z
  .object({
    owner: z.string().trim().min(1),
    thread: thread.optional(),
    reason: z.string().trim().min(1),
    result: z.enum(["Принято", "Исправить", "Исключение"]),
    report: digest.optional(),
    revision: digest.optional(),
  })
  .strict();
const decisions = z.record(digest, record);
export const reviewChoice = z
  .object({
    report: digest,
    frame: line.optional(),
    group: z
      .string()
      .regex(/^[a-f0-9]{16}$/u)
      .optional(),
    device: z
      .string()
      .regex(/^\d+x\d+$/u)
      .optional(),
    owner: line,
    reason: line,
    decision: z.enum(["accept", "repair", "exception"]),
    thread: thread.optional(),
  })
  .strict()
  .refine((value) => Boolean(value.frame) !== Boolean(value.group), {
    message: "Укажите один --frame или --group.",
  });

export function readDecisions(directory: string) {
  const relativePath = "design/reviews.json";
  if (!existsSync(join(directory, relativePath))) {
    return {};
  }
  return decisions.parse(
    JSON.parse(readFileSync(sourceFile(directory, relativePath), "utf8")),
  );
}

export function canDecide(
  row: ReviewRow,
  decision: Action,
  pinned: boolean,
  group: boolean,
) {
  const v = row.verdict;
  if (!v || !row.key || !digest.safeParse(row.key).success) {
    return false;
  }
  if (decision === "repair") {
    return true;
  }
  if (
    v.currentFailure ||
    v.baselineMissing ||
    v.scenariosDiffer ||
    !row.vue?.image ||
    !row.html?.image ||
    (v.scenario && v.scenario !== "assertion") ||
    v.visual === "unavailable" ||
    row.coverage.purpose !== "implementation"
  ) {
    return false;
  }
  if (decision === "accept") {
    return v.visual === "match" && v.verified;
  }
  if (pinned || v.visual !== "different") {
    return false;
  }
  // При групповом исключении не теряем в том же кадре независимое отличие.
  if (group) {
    const changes = row.differences?.comparison;
    if (!changes || changes.limited || changes.total !== 1) {
      return false;
    }
  }
  return true;
}
type Action = keyof typeof actions;

export function reviewRows(
  report: ReturnType<typeof readReview>,
  input: { frame?: string; group?: string; device?: string; all?: boolean },
) {
  const keys = report.groups?.find((g) => g.id === input.group)?.keys;
  const rows = report.rows.filter(
    (row) =>
      (input.all ||
        (input.frame
          ? input.frame === row.entry.id
          : keys?.includes(row.key))) &&
      (!input.device ||
        input.device === row.viewport.width + "x" + row.viewport.height),
  );
  if (!rows.length) {
    throw new Error("В отчёте нет такого кадра, размера или группы.");
  }
  return rows;
}

export function prepareReviewDecision(selected: Workspace, request: unknown) {
  const input = reviewChoice.parse(request);
  const { root, id, directory } = selected;
  const file = join(directory, "design/reviews.json");
  const path = relative(root, file).replaceAll("\\", "/");
  const seal = captureDesignBase(root, id, [file]);
  const report = readReview(root, id, input.report);
  if (
    !report.provenance ||
    report.provenance.source !== workspaceProvenance(root, id).source
  ) {
    throw new Error(
      "Исходники изменились. Обновите экспорт и отчёт перед решением.",
    );
  }
  const rows = reviewRows(report, input);
  if (
    input.decision !== "repair" &&
    (report.removed.length ||
      report.migrationIssues?.length ||
      report.missingBaseline)
  ) {
    throw new Error(
      "Восстановите недостающие связи с эталоном и повторите проверку.",
    );
  }
  const blocked = rows.filter(
    (row) =>
      !canDecide(
        row,
        input.decision,
        report.intent === "repair" || report.intent === "adopt",
        !!input.group,
      ),
  );
  if (blocked.length) {
    throw new Error(
      "Решение неприменимо. Проверьте эталон, ошибки и независимые отличия у " +
        blocked.map((r) => r.entry.id).join(", "),
    );
  }
  const data = readDecisions(directory);
  const before = existsSync(file) ? readFileSync(file, "utf8") : undefined;
  const scope = rows.map(({ entry, viewport, status, key }) => {
    data[key] = {
      owner: input.owner,
      reason: input.reason,
      thread: input.thread ?? data[key]?.thread,
      result: actions[input.decision],
      revision: report.revision,
      report: input.report,
    };
    return { frame: entry.id, viewport, status };
  });
  const next = JSON.stringify(data, null, 2) + "\n";
  const payload = { path, operation: "decision", hash: sha256(next) };
  const result = {
    expected: seal(payload),
    files: [path],
    scope,
    revision: report.revision,
    diff: before === next ? "" : changesDiff(path, before, next),
  };
  function save(expected: string) {
    return withDesignWrite(
      root,
      id,
      payload,
      expected,
      (staging) => {
        mkdirSync(dirname(file), { recursive: true });
        if (
          realpathSync(dirname(file)) !== dirname(file) ||
          (existsSync(file) ? readFileSync(file, "utf8") : undefined) !== before
        ) {
          throw new DesignWriteConflict();
        }
        const temp = join(staging, "decisions.json");
        writeFileSync(temp, next, { flag: "wx" });
        renameSync(temp, file);
        return {
          scope,
          files: [path],
          revision: report.revision,
          decision: actions[input.decision],
        };
      },
      [file],
    );
  }
  return { result, save };
}
