import assert from "node:assert/strict";
import test from "node:test";

import { matchesReview, reviewResults } from "../src/catalog/reviewResults.ts";

test("решение привязано к приложению, ревизии, размеру и фикстуре", () => {
  const viewport = { width: 1440, height: 900 };
  const id = "screens/list/loading";
  const revision = "b".repeat(64);
  const report = {
    app: "web",
    revision,
    rows: [
      {
        entry: { id },
        key: "a".repeat(64),
        viewport,
        selection: { fixture: "long" },
        status: "Исключение",
        decision: { owner: "UX" },
        vue: { violations: [{}] },
      },
    ],
  };
  const [row] = reviewResults(report, "web", revision);
  assert.ok(row);
  assert.equal(row.stale, false);
  assert.equal(row.accessibility, 1);
  assert.equal(row.decision?.owner, "UX");
  assert.ok(matchesReview(row, id, viewport, "long"));
  const reading = { ...viewport, profile: { id: "reading" } };
  assert.ok(!matchesReview(row, id, reading, "long"));
  const result = {
    ...row,
    selection: { ...row.selection, profile: "reading" },
  };
  assert.ok(matchesReview(result, id, reading, "long"));
  assert.ok(!matchesReview(result, id, viewport, "long"));
  assert.ok(!matchesReview(row, id, viewport));
  assert.ok(!matchesReview(row, id, { ...viewport, width: 390 }, "long"));
  assert.ok(reviewResults(report, "web", "c".repeat(64))[0]?.stale);
  assert.throws(() => reviewResults(report, "portal"));
  report.rows[0]!.key = "../file";
  assert.throws(() => reviewResults(report, "web"));
});
