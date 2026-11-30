import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { exportDesign } from "./design-export.mts";

test("публикует только выбранные файлы и сохраняет прошлую сборку при ошибке", (t) => {
  const root = mkdtempSync(join(tmpdir(), "design-export-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, "opendesign");
  const profile = join(source, "prototypes", "profile");
  mkdirSync(profile, { recursive: true });
  mkdirSync(join(source, "design-system"));
  writeFileSync(join(source, "design-system/tokens.css"), ":root {}");
  writeFileSync(join(profile, "view.html"), "Профиль");
  writeFileSync(join(profile, "draft.html"), "Новый черновик");
  writeFileSync(join(profile, "demo.js"), "void 0");
  const manifest = (files: string[]) =>
    writeFileSync(
      join(source, "publish.json"),
      JSON.stringify({
        catalog: [],
        artifacts: { profile: { entry: "view.html", files } },
      }),
    );
  manifest(["demo.js"]);
  const output = exportDesign(root, "profile");
  assert.match(
    readFileSync(join(output, "index.html"), "utf8"),
    /prototypes\/profile\/view\.html/,
  );
  assert.ok(existsSync(join(output, "design-system/tokens.css")));
  assert.ok(existsSync(join(output, "prototypes/profile/demo.js")));
  assert.ok(!existsSync(join(output, "prototypes/profile/draft.html")));
  assert.ok(!existsSync(join(output, "opendesign-build")));
  manifest(["missing.css"]);
  assert.throws(() => exportDesign(root, "profile"), /missing.css/);
  assert.ok(existsSync(join(output, "prototypes/profile/demo.js")));
  manifest(["../../publish.json"]);
  assert.throws(() => exportDesign(root, "profile"), /обычный файл/);
  assert.throws(() => exportDesign(root, "../secret"), /отсутствует/);
  manifest([]);
  assert.equal(exportDesign(root, "profile"), output);
  assert.ok(!existsSync(join(output, "prototypes/profile/demo.js")));
  assert.equal(readFileSync(join(profile, "demo.js"), "utf8"), "void 0");
});
