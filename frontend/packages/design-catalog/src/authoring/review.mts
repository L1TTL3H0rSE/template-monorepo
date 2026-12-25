import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import { acceptedChecks, checkKey, readAccepted } from "../accepted.mts";
import { prepareAcceptance, rowCheck } from "../cli/acceptance.mts";
import { prepareReviewDecision, readDecisions } from "../cli/decisions.mts";
import { readReview, recentReports } from "../cli/read-review.mts";
import { workspace } from "../cli/workspace.mts";
import { sourceFile } from "../resources.mts";
import { sha256, workspaceProvenance } from "../snapshot.mts";

const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const change = { input: z.unknown(), expected: digest.optional() };
const command = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("list") }).strict(),
  z.object({ operation: z.literal("open"), report: digest }).strict(),
  z
    .object({ operation: z.literal("images"), report: digest, key: digest })
    .strict(),
  z.object({ operation: z.literal("decision"), ...change }).strict(),
  z.object({ operation: z.literal("acceptance"), ...change }).strict(),
]);

export function reviewOperation(root: string, id: string, value: unknown) {
  const selected = workspace(root, id);
  const dir = join(selected.root, "dist/design", selected.id, "reviews");
  const args = command.parse(value);
  if (args.operation === "list") {
    return { reports: recentReports(selected.root, selected.id) };
  }
  if (args.operation === "decision" || args.operation === "acceptance") {
    const prepare =
      args.operation === "decision" ? prepareReviewDecision : prepareAcceptance;
    const { save, result } = prepare(selected, args.input);
    return args.expected ? save(args.expected) : result;
  }
  const data = readReview(root, id, args.report);
  if (args.operation === "images") {
    const row = data.rows.find((row) => row.key === args.key);
    if (!row) {
      throw new Error("Кадр отсутствует в отчёте.");
    }
    const images = [];
    for (const [side, capture] of [
      ["HTML", row.html],
      ["Vue", row.vue],
      ["Прежний HTML", row.oldHtml],
      ["Прежний Vue", row.oldVue],
    ] as const) {
      const name = capture?.image;
      if (!name || !/^[a-f0-9]{64}\.png$/u.test(name)) {
        continue;
      }
      const path = sourceFile(dir, name);
      if (statSync(path).size > 12_000_000) {
        throw new Error("Большой снимок доступен в исходном отчёте.");
      }
      const file = readFileSync(path);
      if (sha256(file) + ".png" !== name) {
        throw new Error("Повреждён снимок отчёта.");
      }
      images.push({
        side,
        src: "data:image/png;base64," + file.toString("base64"),
      });
    }
    return { images };
  }
  const records = readDecisions(selected.directory);
  const accepted = acceptedChecks(readAccepted(selected.directory));
  return {
    revision: data.revision,
    intent: data.intent,
    previous: data.previous,
    stale: workspaceProvenance(root, id).source !== data.provenance?.source,
    groups: data.groups ?? [],
    issues: [
      ...data.removed,
      ...(data.migrationIssues ?? []),
      ...(data.missingBaseline ? [data.missingBaseline] : []),
    ],
    rows: data.rows.map((row) => {
      const {
        entry,
        key,
        status,
        viewport,
        verdict,
        selection,
        differences,
        decision,
        vue,
        html,
      } = row;
      const check = rowCheck(row);
      const base = accepted.get(checkKey(check));
      return {
        key,
        frame: entry.id,
        title: entry.title,
        status,
        device: viewport.width + "x" + viewport.height,
        profile: selection.profile,
        design: verdict?.design,
        implementation: verdict?.implementation,
        visual: verdict?.visual,
        scenario: selection.scenario,
        changes: (differences?.comparison?.changes ?? []).slice(0, 8),
        decision: records[key] ?? decision,
        check,
        // Справочник не закрепляется, ждать его принятия не нужно.
        accepted:
          row.coverage.purpose === "documentation"
            ? undefined
            : base
              ? {
                  revision: base.approval.revision,
                  owner: base.approval.owner,
                  date: base.approval.date,
                  previous: base.previous,
                }
              : null,
        failures: [vue, html].flatMap((capture) => [
          ...(capture?.violations ?? []).map((v) => v.rule),
          ...(capture?.errors ?? []),
          ...(capture?.scenario?.passed === false
            ? ["Не пройден сценарий " + capture.scenario.id]
            : []),
        ]),
      };
    }),
  };
}
export type LocalReview = Extract<
  ReturnType<typeof reviewOperation>,
  { rows: unknown }
>;
