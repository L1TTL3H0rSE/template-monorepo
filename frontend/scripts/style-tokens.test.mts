import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

import { designTokenViolations } from "./check-design.mts";
import { designAppFixture } from "./fixtures/design-app.mts";
import {
  fileTokenViolations,
  styleTokenViolations,
} from "../packages/components/scripts/check-style-tokens.mts";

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

test("проверка читает HTML выбранного приложения и проверяет стили приложений по отдельности", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "design-tokens-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const write = (file: string, content: string) => {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  };
  designAppFixture(root, "web");
  designAppFixture(root, "admin");
  write(
    "applications/web/opendesign/publish.json",
    '{"catalog":["preview.html"],"artifacts":{}}',
  );
  write(
    "applications/admin/opendesign/publish.json",
    '{"catalog":[],"artifacts":{}}',
  );
  write(
    "applications/web/opendesign/preview.html",
    '<link rel="stylesheet" href="theme.css"><style>p { color: red }</style>',
  );
  write("applications/web/opendesign/theme.css", "p { color: red }");
  write("applications/web/app/main.css", "p { color: var(--color-text) }");
  write("applications/admin/app/main.css", "p { color: red }");

  const violations = await designTokenViolations(root, "web");
  assert.deepEqual(violations.map((line) => line.split(":")[0]).sort(), [
    "applications/web/opendesign/preview.html",
    "applications/web/opendesign/theme.css",
  ]);
  const admin = await designTokenViolations(root, "admin");
  assert.deepEqual(
    admin.map((line) => line.split(":")[0]),
    ["applications/admin/app/main.css"],
  );
});

test("проверяет токены экранов и Vue-фреймов в новых каталогах", (t) => {
  const root = mkdtempSync(join(tmpdir(), "design-tokens-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const files = [
    "applications/web/screens/home/Home.css",
    "applications/web/design/frames/Home.css",
    "packages/components/design/frames/Modal.css",
  ];
  for (const file of files) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, ".probe { color: red }");
  }
  assert.equal(styleTokenViolations(root, []).length, files.length);
});
