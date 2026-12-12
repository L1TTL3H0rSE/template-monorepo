import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  readFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { affected } from "./projects.mts";
import { prepareDesign } from "../packages/design-catalog/src/cli/prepare.mts";
import {
  createFiles,
  screenFiles,
} from "../packages/design-catalog/src/cli/scaffold.mts";
import {
  appIds,
  assertAppId,
  workspace,
} from "../packages/design-catalog/src/cli/workspace.mts";
import { discoverFrames } from "../packages/design-catalog/src/discover.mts";

test("семь приложений выбирают только своих потребителей и транзитивные зависимости", (t) => {
  const root = mkdtempSync(join(tmpdir(), "design graph "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function pkg(dir: string, name: string, deps: string[]) {
    const path = join(root, dir, name);
    mkdirSync(path, { recursive: true });
    writeFileSync(
      join(path, "package.json"),
      JSON.stringify({
        name,
        dependencies: Object.fromEntries(
          deps.map((dep) => [dep, "workspace:*"]),
        ),
      }),
    );
    if (dir === "applications") {
      writeFileSync(
        join(path, "design.config.ts"),
        'export default {id:"' + name + '",title:"' + name + '"};',
      );
    }
  }
  pkg("packages", "tokens", []);
  pkg("packages", "components", ["tokens"]);
  pkg("packages", "finance", ["components"]);
  for (let i = 1; i <= 7; i++) {
    pkg("applications", "app" + i, [i <= 2 ? "finance" : "components"]);
  }
  const ids = appIds(root);
  assert.equal(ids.length, 7);
  const select = (files?: string[]) => [...affected(root, ids, files).keys()];
  assert.deepEqual(select(["applications/app4/screens/Page.vue"]), ["app4"]);
  assert.deepEqual(select(["packages/finance/src/price.ts"]), ["app1", "app2"]);
  assert.deepEqual(select(["packages/tokens/src/colors.json"]), ids);
  assert.deepEqual(select(["applications/removed/package.json"]), ids);
  assert.deepEqual(select(["pnpm-lock.yaml"]), ids);
  assert.deepEqual(select(), ids);
  assert.deepEqual(select([]), []);
  assert.throws(() => workspace(root, "../app7"), /--app/);
  const app = join(root, "applications/app1");
  symlinkSync(
    join(root, "applications/app2"),
    join(app, "opendesign"),
    "junction",
  );
  assert.throws(() => workspace(root, "app1"), /через ссылку/);
  writeFileSync(
    join(root, "applications/app3/design.config.ts"),
    'export default {id:"wrong"}',
  );
  assert.throws(() => workspace(root, "app3"), /ID должен совпадать/);
  assert.throws(() => workspace(root, ""), /--app/);
  assert.equal(
    workspace(root, "app4").project,
    join(root, "applications/app4/opendesign"),
  );
  for (const name of [
    "..",
    "CON",
    "aux",
    "billing/one",
    "components",
    "rev",
    "latest",
  ]) {
    assert.throws(() => assertAppId(name));
  }
});

test("Node отклоняет алиас Vite и импорт без расширения в зависимости дескриптора", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "design-imports-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "package.json"), '{"type":"module"}');
  for (const [index, request] of ["~/state.ts", "./state"].entries()) {
    const folder = join(dir, String(index));
    mkdirSync(folder);
    writeFileSync(join(folder, "Page.frame.vue"), "<template />");
    writeFileSync(
      join(folder, "Page.frames.ts"),
      'import "./input.ts"; export default {};',
    );
    writeFileSync(
      join(folder, "input.ts"),
      "import " + JSON.stringify(request) + ";",
    );
    writeFileSync(join(folder, "state.ts"), "export default {};");
    assert.throws(
      () => discoverFrames([folder]),
      /Cannot find|Invalid module|not a valid package/u,
    );
  }
});

test("две витрины используют одну генерацию и восстанавливаются после сбоя", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "design prepare "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const apps = ["billing", "portal"];
  for (const id of apps) {
    const dir = join(root, "applications", id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "design.config.ts"),
      "export default {id:'" + id + "'};",
    );
  }
  const scripts = join(root, "packages/components/scripts");
  mkdirSync(scripts, { recursive: true });
  mkdirSync(join(root, "opendesign/design-system"), { recursive: true });
  const file = join(scripts, "prepare-design-system.mts");
  const generate = () => Promise.all(apps.map((id) => prepareDesign(root, id)));
  writeFileSync(file, "throw Error('failure');");
  await assert.rejects(prepareDesign(root, apps[0]), /failure/);
  const lock = join(root, ".cache/design-system.lock");
  assert.equal(existsSync(lock), false);
  writeFileSync(lock, "2147483647");
  writeFileSync(
    file,
    `import {appendFileSync, writeFileSync} from "node:fs";
    appendFileSync("calls", "1");
    writeFileSync("../../.cache/design-system.catalog.json","{}");
    for (const name of ["tokens.css","components.html","samples.js","catalog.json"])
      writeFileSync("../../opendesign/design-system/" + name,"ready");`,
  );
  await generate();
  await generate();
  assert.equal(readFileSync(join(scripts, "../calls"), "utf8"), "1");
  for (const name of ["DESIGN.md", "links.html", "manifest.json"]) {
    writeFileSync(join(root, "opendesign/design-system", name), "updated");
    await generate();
    for (const id of apps) {
      assert.equal(
        readFileSync(
          join(root, "applications", id, "opendesign/design-system", name),
          "utf8",
        ),
        "updated",
      );
    }
  }
  assert.equal(readFileSync(join(scripts, "../calls"), "utf8"), "1111");
  for (const id of apps) {
    assert.equal(
      readFileSync(
        join(root, "applications", id, "opendesign/design-system/tokens.css"),
        "utf8",
      ),
      "ready",
    );
  }
});

test("генератор сохраняет ручные правки и не оставляет половину фрейма при конфликте", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "design fixture "));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const files = screenFiles(
    dir,
    "invoice",
    "Счёт",
    false,
    { empty: "prototypes/invoice/empty.html" },
    { empty: "Пусто" },
  );
  assert.match(files["screens/invoice/InvoiceScreen.vue"]!, /<main>.*<h1>/u);
  await createFiles(dir, files);
  assert.match(
    readFileSync(join(dir, "design/frames/InvoiceScreen.frames.ts"), "utf8"),
    /\/model";\n\nimport type View/u,
  );
  const path = join(dir, "screens/invoice/InvoiceScreen.vue");
  writeFileSync(path, "ручная правка");
  await assert.rejects(
    () => createFiles(dir, { "other.txt": "проверка", ...files }),
    /уже существует/,
  );
  assert.equal(readFileSync(path, "utf8"), "ручная правка");
  assert.equal(existsSync(join(dir, "other.txt")), false);
  await assert.rejects(
    () => createFiles(dir, { "../file.txt": "не записывать" }),
    /вне проекта/,
  );
  assert.throws(
    () => screenFiles(dir, "chip", "Чип", true, {}, {}, "../outside.vue"),
    /screens/,
  );
});
