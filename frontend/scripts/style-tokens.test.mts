import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

import { designTokenViolations } from "./check-design.mts";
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

test("проверка читает переименованные проект и каталог, а также второе приложение", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "design-tokens-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const write = (file: string, content: string) => {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  };
  write(
    "design.config.json",
    JSON.stringify({
      project: "mockups",
      env: "applications/portal/.env",
      catalog: "applications/portal/design/renamed.mts",
    }),
  );
  write("mockups/publish.json", '{"catalog":[],"artifacts":{}}');
  write(
    "applications/portal/design/renamed.mts",
    'export const catalog = { sections: [{ id: "screens", items: [{ frames: { default: "preview.html" } }] }] };',
  );
  write(
    "mockups/preview.html",
    '<link rel="stylesheet" href="theme.css"><style>p { color: red }</style>',
  );
  write("mockups/theme.css", "p { color: red }");
  write("applications/portal/app/main.css", "p { color: var(--color-text) }");
  write("applications/admin/app/main.css", "p { color: red }");

  const violations = await designTokenViolations(root);
  assert.deepEqual(violations.map((line) => line.split(":")[0]).sort(), [
    "applications/admin/app/main.css",
    "mockups/preview.html",
    "mockups/theme.css",
  ]);
});
