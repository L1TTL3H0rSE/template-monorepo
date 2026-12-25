import assert from "node:assert/strict";
import { globSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { checkSuite, reviewArgs, reviewCommands } from "./design-ci.mts";

test("обязательный прогон отклоняет удалённые, пропущенные и неполные браузерные тесты", () => {
  const files = globSync("*-browser.test.mts", {
    cwd: join(import.meta.dirname, "../packages/design-catalog/test"),
  });
  const playground = "playground-browser.test.mts";
  const passed = files.map((file) => ({
    file,
    success: true,
    counts: {
      passed: 6,
      skipped: 0,
      todo: 0,
      cancelled: 0,
    },
  }));
  checkSuite(files, passed);
  const remaining = passed.filter(({ file }) => file !== playground);
  assert.throws(
    () =>
      checkSuite(
        remaining.map((row) => row.file),
        remaining,
      ),
    /playground-browser/,
  );
  assert.throws(
    () => checkSuite([...files, "new-browser.test.mts"], passed),
    /new-browser/,
  );
  const result = passed.find(({ file }) => file === playground)!;
  for (const change of [
    { passed: 5 },
    { skipped: 1 },
    { todo: 1 },
    { cancelled: 1 },
  ]) {
    assert.throws(
      () =>
        checkSuite(files, [
          ...remaining,
          { ...result, counts: { ...result.counts, ...change } },
        ]),
      /playground-browser/,
    );
  }
});

test("review сохраняет имена файлов и расширяет область при удалении приложения", () => {
  assert.deepEqual(
    reviewArgs("shop", ["applications/shop/screens/Price Card.vue"]),
    [
      "--app",
      "shop",
      "--strict",
      "--changed=applications/shop/screens/Price Card.vue",
    ],
  );
  for (const paths of [
    [],
    ["packages/design-catalog/runtime/Frame.vue"],
    ["applications/shop/opendesign/publish.json"],
    ["applications/deleted/package.json"],
    ["x".repeat(25000)],
  ]) {
    assert.deepEqual(reviewArgs("shop", paths), ["--app", "shop", "--strict"]);
  }
});

test("CI сверяет текущую пару и отдельно принятые макеты в той же области", () => {
  const changed = "--changed=applications/shop/screens/Card.vue";
  assert.deepEqual(
    reviewCommands("shop", ["applications/shop/screens/Card.vue"]),
    [
      ["review.mts", "--app", "shop", "--strict", changed],
      ["accept.mts", "check", "--app", "shop", changed],
    ],
  );
});
