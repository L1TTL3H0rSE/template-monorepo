import assert from "node:assert/strict";
import test from "node:test";

import { reviewVerdict } from "../src/cli/review-verdict.mts";

const html = { status: "ok" as const, image: "html.png" };
const vue = { status: "ok" as const, image: "vue.png" };
const pair = {
  purpose: "implementation",
  baseline: true,
  legacy: false,
  inventory: false,
  intent: "design" as const,
  oldHtml: html,
  oldVue: vue,
  html,
  vue,
  comparison: { equal: false },
};

test("неизменная разница остаётся различием, даже если ни одна сторона не изменилась", () => {
  const result = reviewVerdict(pair);
  assert.equal(result.design, "unchanged");
  assert.equal(result.implementation, "unchanged");
  assert.equal(result.visual, "different");
  assert.equal(result.verified, false);
  assert.equal(result.strictFailure, true);
  assert.equal(result.status, "На ревью");
});
test("исправленная ошибка доступности видна отдельно от текущих проверок", () => {
  const violation = { ...vue, violations: [{ rule: "label", targets: [] }] };
  const fixed = reviewVerdict({
    ...pair,
    oldVue: violation,
    vue: html,
    comparison: { equal: true },
  });
  assert.equal(fixed.previousFailure, true);
  assert.equal(fixed.strictFailure, false);
  assert.equal(fixed.verified, true);
  const failure = reviewVerdict({
    ...pair,
    vue: violation,
    decision: "Принято",
  });
  assert.equal(failure.rejected, true);
  assert.equal(failure.verified, false);
  assert.equal(failure.status, "Ошибка");
});
test("исправление по эталону нельзя закрыть одновременной правкой обеих сторон", () => {
  const both = { ...pair, html: vue, comparison: { equal: true } };
  assert.equal(reviewVerdict(both).design, "changed");
  assert.equal(reviewVerdict(both).verified, true);
  const repair = reviewVerdict({
    ...both,
    intent: "repair",
    decision: "Принято",
  });
  assert.equal(repair.verified, false);
  assert.equal(repair.rejected, true);
});
test("пропавшая база не выдаётся за изменённый эталон", () => {
  for (const intent of ["repair", "adopt"] as const) {
    const result = reviewVerdict({
      ...pair,
      intent,
      oldHtml: undefined,
      oldVue: undefined,
      comparison: undefined,
    });
    assert.equal(result.status, "Нет прошлой версии");
    assert.equal(result.strictFailure, true);
  }
});
test("закреплённый макет без Vue проверяется на изменения", () => {
  const prototype = {
    ...pair,
    intent: "repair" as const,
    purpose: "prototype",
    vue: undefined,
    oldVue: undefined,
    comparison: undefined,
  };
  const same = reviewVerdict(prototype);
  assert.deepEqual([same.status, same.strictFailure], ["HTML-макет", false]);
  const edited = reviewVerdict({ ...prototype, html: vue });
  assert.deepEqual(
    [edited.status, edited.strictFailure],
    ["Эталон изменён", true],
  );
  const added = reviewVerdict({ ...prototype, oldHtml: undefined });
  assert.equal(added.strictFailure, false);
});
test("обратное уточнение проверяет HTML по зафиксированному Vue и его ресурсам", () => {
  const adopt = {
    ...pair,
    intent: "adopt" as const,
    html: vue,
    comparison: { equal: true },
    oldVue: { ...vue, dependencies: "a" },
    vue: { ...vue, dependencies: "a" },
  };
  const accepted = reviewVerdict(adopt);
  assert.equal(accepted.reference, "previous-vue");
  assert.equal(accepted.verified, true);
  assert.equal(accepted.strictFailure, false);
  for (const change of [
    { oldVue: html },
    { vue: { ...vue, dependencies: "b" } },
    { oldVue: undefined },
    { scenariosDiffer: true },
    { oldVue: { ...vue, violations: [{ rule: "label", targets: [] }] } },
    { comparison: { equal: false } },
  ]) {
    const result = reviewVerdict({
      ...adopt,
      ...change,
      decision: "Исключение",
    });
    assert.equal(result.verified, false);
    assert.equal(result.rejected, true);
  }
});
test("инвентаризация, пропажа эталона и незавершённое сравнение не дают ложного успеха", () => {
  for (const change of [
    { inventory: true },
    { html: undefined },
    { vue: undefined },
    { legacy: true },
    { checkpointMissing: true },
  ]) {
    const verdict = reviewVerdict({
      ...pair,
      ...change,
      decision: "Принято",
      comparison: { equal: true },
    });
    assert.equal(verdict.verified, false);
    assert.equal(verdict.strictFailure, true);
  }
  const missing = reviewVerdict({
    ...pair,
    vue: html,
    oldVue: undefined,
    comparison: { equal: true },
  });
  assert.equal(missing.verified, true);
  assert.equal(missing.baselineMissing, true);
  assert.equal(missing.strictFailure, true);
  for (const purpose of ["documentation", "prototype"]) {
    const verdict = reviewVerdict({
      ...pair,
      purpose,
      html: purpose === "prototype" ? html : undefined,
      vue: purpose === "documentation" ? vue : undefined,
    });
    assert.equal(verdict.verified, false);
    assert.equal(verdict.strictFailure, false);
  }
});
