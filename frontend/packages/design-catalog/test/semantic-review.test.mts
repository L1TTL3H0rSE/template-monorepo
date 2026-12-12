import assert from "node:assert/strict";
import test from "node:test";

import { canDecide } from "../src/cli/decisions.mts";
import type { Capture, ReviewRow } from "../src/cli/review-report.mts";
import { evidenceIdentity, reviewVerdict } from "../src/cli/review-verdict.mts";
import {
  attachLayout,
  differences,
  explain,
  type MeasurementSet,
  reviewGroups,
} from "../src/cli/semantic-review.mts";

const button = {
  id: "button[1]",
  role: "button",
  box: [10, 10, 100, 40],
  label: "private-name",
  text: "private-text",
  lines: 1,
  css: { gap: "8px", color: "red" },
};
const before: MeasurementSet = {
  elements: [button],
  colors: { red: ["--primary-main-color", "--unrelated-color"] },
  limited: false,
};
const after: MeasurementSet = {
  ...before,
  elements: [{ ...button, css: { ...button.css, color: "blue" } }],
  colors: { blue: ["--primary-main-color"] },
};
const html: Capture = {
  status: "ok",
  image: "a.png",
  layout: "same",
  dependencies: "css",
};
const vue: Capture = { ...html, image: "b.png" };

function row(id: string, next: MeasurementSet) {
  const verdict = reviewVerdict({
    html,
    vue,
    baseline: false,
    intent: "design",
    legacy: false,
    purpose: "implementation",
    inventory: false,
    comparison: { equal: false },
  });
  return {
    key: id.repeat(64),
    html,
    vue,
    verdict,
    coverage: { purpose: "implementation" },
    differences: { comparison: differences(before, next) },
  } as ReviewRow;
}

test("различает перенос, интервал, исчезновение и доступное имя без публикации текста", () => {
  const extra = { ...button, id: "link[1]", role: "link" };
  const result = differences(
    { ...before, elements: [button, extra] },
    {
      ...before,
      elements: [
        {
          ...button,
          label: "",
          lines: 2,
          css: { ...button.css, gap: "16px" },
          box: [10, 10, 90, 60],
        },
      ],
    },
  );
  assert.deepEqual(
    result.changes.map((item) => item.group),
    ["name", "gap", "wrap", "structure", "size", "size"],
  );
  assert.ok(!JSON.stringify(result).includes("private-"));
  const changed = attachLayout(
    { ...html },
    { ...before, elements: [{ ...button, label: "" }] },
  );
  assert.equal(
    explain(attachLayout({ ...html }, before), changed)?.changes[0]?.property,
    "Доступное имя",
  );
  assert.equal(
    explain(
      attachLayout({ ...html }, before),
      attachLayout({ ...vue }, before),
      true,
    ),
    undefined,
  );
});

test("общий токен образует одну группу, исключение не скрывает независимую ошибку", () => {
  const a = row("a", after);
  const b = row("b", {
    ...after,
    elements: [{ ...after.elements[0]!, label: "" }],
  });
  const groups = reviewGroups([a, b]);
  assert.match(groups[0]!.title, /--primary-main-color/u);
  assert.deepEqual(groups[0]!.keys, [a.key, b.key]);
  assert.equal(groups.length, 2);
  assert.ok(canDecide(a, "exception", false, true));
  assert.ok(!canDecide(b, "exception", false, true));
  assert.ok(!canDecide(a, "exception", true, false));
  assert.ok(
    !canDecide(
      { ...a, verdict: { ...a.verdict, currentFailure: true } },
      "exception",
      false,
      false,
    ),
  );
  assert.ok(
    !canDecide(row("c", { ...after, limited: true }), "exception", false, true),
  );
});

test("погрешность растра у подтверждённой пары не теряет решение. Смена входов и расхождения дают новые ключи", () => {
  assert.deepEqual(evidenceIdentity(html, true), evidenceIdentity(vue, true));
  assert.notDeepEqual(
    evidenceIdentity(html, false),
    evidenceIdentity(vue, false),
  );
  for (const patch of [
    { dependencies: "new" },
    { layout: "new" },
    { violations: [{ rule: "label", targets: [] }] },
    { dependencies: undefined },
    { status: "failed" as const },
  ]) {
    assert.notDeepEqual(
      evidenceIdentity(html, true),
      evidenceIdentity({ ...vue, ...patch }, true),
    );
  }
  const changed = reviewVerdict({
    html,
    vue,
    oldVue: vue,
    oldHtml: { ...html, dependencies: "old" },
    baseline: true,
    intent: "repair",
    legacy: false,
    purpose: "implementation",
    inventory: false,
    comparison: { equal: true },
    decision: "Принято",
  });
  assert.equal(changed.status, "Эталон изменён");
  assert.equal(changed.strictFailure, true);
  assert.ok(
    !canDecide({ ...row("b", after), verdict: changed }, "accept", true, false),
  );
});
