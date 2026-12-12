import type { ReviewRow } from "../cli/review-report.mts";
import type { Viewport } from "../viewports.ts";

export function reviewResults(data: unknown, app: string, revision?: string) {
  const report = data as { app: string; revision: string; rows: ReviewRow[] };
  if (
    report?.app !== app ||
    !/^[a-f0-9]{64}$/u.test(report.revision) ||
    !Array.isArray(report.rows)
  ) {
    throw new Error("Не удалось прочитать отчёт этого приложения");
  }
  return report.rows.map(
    ({
      entry,
      selection,
      key,
      viewport,
      status,
      decision,
      vue,
      html,
      verdict,
    }) => {
      if (!/^[a-f0-9]{64}$/u.test(key)) {
        throw new Error("Недопустимый ключ проверки");
      }
      return {
        id: entry.id,
        key,
        viewport,
        selection,
        decision,
        status,
        verdict,
        revision: report.revision,
        stale: !!revision && report.revision !== revision,
        accessibility:
          (vue?.violations?.length ?? 0) + (html?.violations?.length ?? 0),
      };
    },
  );
}
export type ReviewResult = ReturnType<typeof reviewResults>[number];

export function matchesReview(
  row: ReviewResult,
  id: string,
  viewport: Viewport & { profile?: { id: string } },
  fixture?: string,
) {
  return (
    row.id === id &&
    row.viewport.width === viewport.width &&
    row.viewport.height === viewport.height &&
    row.selection.profile === viewport.profile?.id &&
    row.selection.fixture === fixture
  );
}
