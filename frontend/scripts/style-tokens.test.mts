import assert from "node:assert/strict";
import test from "node:test";

import { fileTokenViolations } from "../packages/components/scripts/check-style-tokens.mts";

test("проверка цветов и радиусов различает литералы и токены в исходном SCSS и CSS", () => {
  for (const [file, wrap] of [
    [
      "sample.vue",
      (css: string) =>
        '<template><i/></template><style lang="scss">' + css + "</style>",
    ],
    ["sample.css", (css: string) => css],
  ] as const) {
    const violations = fileTokenViolations(
      file,
      wrap(
        ".sample { background: linear-gradient(var(--start), #fff); border: 1px solid red; border-start-end-radius: 0 5%; }",
      ),
    );
    for (const property of [
      "background",
      "border",
      "border-start-end-radius",
    ]) {
      assert.ok(
        violations.some((line) =>
          line.startsWith(file + ": " + property + ":"),
        ),
        violations.join("\n"),
      );
    }
    assert.deepEqual(
      fileTokenViolations(
        file,
        wrap(
          ".sample { border: 1px solid currentColor; background: transparent; color: rgb(var(--ink)); fill: url(#fff); border-radius: 0 var(--radius-large) / var(--radius-small); }",
        ),
      ),
      [],
    );
  }
  assert.deepEqual(
    fileTokenViolations(
      "sample.vue",
      '<template><i/></template><style lang="scss">i { border-radius: $radius-small; --local-radius: #{$radius-small}; }</style>',
    ),
    [],
  );
});
