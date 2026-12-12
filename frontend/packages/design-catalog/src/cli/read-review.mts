import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { join } from "node:path";

import type { ReviewRow } from "./review-report.mts";
import type { reviewGroups } from "./semantic-review.mts";
import { assertAppId } from "./workspace.mts";
import { reviewResults } from "../catalog/reviewResults.ts";
import { sourceFile } from "../resources.mts";
import { sha256 } from "../snapshot.mts";

type Provenance = { source: string; commit?: string };
type Report = {
  app: string;
  revision: string;
  previous?: string;
  provenance?: Provenance;
  previousProvenance?: Provenance;
  intent: "design" | "repair" | "adopt";
  removed: string[];
  groups?: ReturnType<typeof reviewGroups>;
  missingBaseline?: string;
  migrationIssues?: string[];
  rows: ReviewRow[];
};

export function recentReports(root: string, app: string) {
  if (app !== "components") {
    assertAppId(app);
  }
  const dir = join(root, "dist/design", app, "reviews");
  if (!existsSync(dir)) {
    return [];
  }
  if (realpathSync(dir) !== dir) {
    throw new Error("Путь к отчётам ведёт через ссылку.");
  }
  return readdirSync(dir, { withFileTypes: true })
    .filter((item) => item.isFile() && /^[a-f0-9]{64}\.json$/u.test(item.name))
    .map((item) => ({
      id: item.name.slice(0, -5),
      date: statSync(sourceFile(dir, item.name)).mtimeMs,
    }))
    .sort((a, b) => b.date - a.date)
    .slice(0, 30);
}

export function readReview(root: string, app: string, id: string) {
  if (app !== "components") {
    assertAppId(app);
  }
  if (!/^[a-f0-9]{64}$/u.test(id)) {
    throw new Error("Неверный ID отчёта.");
  }
  const dir = join(root, "dist/design", app, "reviews");
  const read = (ext: string) => readFileSync(sourceFile(dir, id + ext), "utf8");
  const json = read(".json");
  const report: Report = JSON.parse(json);
  reviewResults(report, app);
  // Ссылка на сам отчёт вставляется уже после хеширования. Берём сохранённый
  // HTML, чтобы изменение стилей генератора не ломало старые отчёты.
  const prefix = '<a href="../rev/' + report.revision + "/index.html#";
  const template = read(".html").replaceAll(
    prefix + "report=" + id + "&amp;",
    prefix,
  );
  if (sha256(json + template) !== id) {
    throw new Error("Содержимое отчёта не соответствует его ID.");
  }
  return report;
}
