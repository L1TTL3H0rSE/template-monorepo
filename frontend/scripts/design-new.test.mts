import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("создаёт самостоятельный черновик и сохраняет существующие варианты", (t) => {
  const root = mkdtempSync(join(tmpdir(), "design new "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const script = join(root, "scripts", "design-new.mts");
  const prototypes = join(root, "opendesign", "prototypes");
  mkdirSync(join(root, "scripts"));
  mkdirSync(prototypes, { recursive: true });
  mkdirSync(join(root, "applications", "web"), { recursive: true });
  writeFileSync(
    join(root, "applications", "web", ".env"),
    "NUXT_PUBLIC_OPENDESIGN_PROJECT_URL=http://localhost:7456/projects/abc\n",
  );
  copyFileSync(new URL("./design-new.mts", import.meta.url), script);
  const utility = "applications/web/app/utils/designFrames.ts";
  mkdirSync(join(root, "applications/web/app/utils"), { recursive: true });
  copyFileSync(new URL("../" + utility, import.meta.url), join(root, utility));
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
  const created = run("orders", "--title", "Заказы <B2B>");
  assert.equal(created.status, 0, created.stderr);
  assert.ok(
    created.stdout.includes(
      "http://localhost:7456/projects/abc/files/prototypes/orders/index.html",
    ),
  );
  const file = join(prototypes, "orders", "index.html");
  const original = readFileSync(file, "utf8");
  assert.ok(original.includes("Заказы &lt;B2B&gt;"));
  assert.ok(original.includes('href="../../design-system/tokens.css"'));
  assert.notEqual(run("orders").status, 0);
  assert.equal(readFileSync(file, "utf8"), original);
  assert.notEqual(run("../outside").status, 0);
  assert.notEqual(run("con").status, 0);
  assert.equal(run("field", "--component").status, 0);
  assert.ok(
    readFileSync(join(prototypes, "field", "index.html"), "utf8").includes(
      "Пример компонента",
    ),
  );
});
