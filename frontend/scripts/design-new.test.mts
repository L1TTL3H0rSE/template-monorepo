import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("создаёт самостоятельный черновик и сохраняет существующие варианты", (t) => {
  const root = mkdtempSync(join(tmpdir(), "design new "));
  writeFileSync(
    join(root, "design.config.json"),
    JSON.stringify({
      project: "opendesign",
      env: "applications/web/.env",
      catalog: "unused.ts",
    }),
  );
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const script = fileURLToPath(
    new URL("../packages/design-catalog/src/cli/new.mts", import.meta.url),
  );
  const prototypes = join(root, "opendesign", "prototypes");
  mkdirSync(join(root, "scripts"));
  mkdirSync(prototypes, { recursive: true });
  mkdirSync(join(root, "applications", "web"), { recursive: true });
  writeFileSync(
    join(root, "applications", "web", ".env"),
    "NUXT_PUBLIC_OPENDESIGN_PROJECT_URL=http://localhost:7456/projects/abc\n",
  );
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [script, ...args], {
      cwd: root,
      encoding: "utf8",
    });
  const created = run("orders", "--title", "Заказы <B2B>");
  assert.equal(created.status, 0, created.stderr);
  assert.match(created.stdout, /pnpm design:prepare/u);
  assert.ok(
    created.stdout.includes(
      "http://localhost:7456/projects/abc/files/prototypes/orders/index.html",
    ),
  );
  const file = join(prototypes, "orders", "index.html");
  const original = readFileSync(file, "utf8");
  assert.match(
    readFileSync(join(prototypes, "orders/DECISION.md"), "utf8"),
    /Причина выбора/,
  );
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
