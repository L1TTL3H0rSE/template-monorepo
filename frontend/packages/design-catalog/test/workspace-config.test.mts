import assert from "node:assert/strict";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { appContracts } from "../src/app-contracts.mts";
import { prepareInputs } from "../src/cli/prepare.mts";
import { designProject } from "../src/project-catalog.mts";
import { componentsPath } from "../src/workspace-config.mts";

test("Zod 3 в tooling обнаруживается до открытия вкладки Nuxt", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "opendesign-zod-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const app = join(root, "node_modules/zod");
  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, "package.json"), '{"version":"3.25.76"}');
  function load(name: string) {
    const tool = join(root, "packages", name);
    mkdirSync(join(tool, "cli"), { recursive: true });
    for (const file of ["cli/workspace.mts", "workspace-config.mts"]) {
      copyFileSync(join(import.meta.dirname, "../src", file), join(tool, file));
    }
    return import(pathToFileURL(join(tool, "cli/workspace.mts")).href);
  }
  await assert.rejects(load("shared-version"), /Zod 4\.x.*3\.25\.76/u);
  const local = join(root, "packages/isolated/node_modules/zod");
  mkdirSync(local, { recursive: true });
  writeFileSync(join(local, "package.json"), '{"version":"4.4.3"}');
  await load("isolated");
});

test("конфигурация workspace распознаёт только совместимую версию и локальный пакет", (t) => {
  const root = mkdtempSync(join(tmpdir(), "opendesign-config-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  assert.equal(componentsPath(root), "packages/components");
  const select = (components: string, version = 1) =>
    writeFileSync(
      join(root, "design.workspace.json"),
      JSON.stringify({ version, components }),
    );
  select("packages/kit", 2);
  assert.throws(() => componentsPath(root), /ожидается 1, получена 2/u);
  for (const path of ["../kit", "packages/../kit", "packages/*", "/tmp/kit"]) {
    select(path);
    assert.throws(() => componentsPath(root), /design.workspace.json/u);
  }
  select("packages/kit");
  assert.throws(() => componentsPath(root), /локальный пакет/u);
});

test("два приложения используют другую библиотеку без её приватного SFC-ридера", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "opendesign-consumer-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const write = (file: string, text: string) => {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    return path;
  };
  write("design.workspace.json", '{"version":1,"components":"packages/kit"}');
  write("packages/kit/package.json", '{"name":"@portal/ui"}');
  const ui = join(root, "packages/kit");
  assert.equal(designProject(root, "components").directory, ui);
  assert.ok(prepareInputs(root).includes(join(ui, "src")));
  const vue = dirname(
    createRequire(import.meta.url).resolve("vue/package.json"),
  );
  for (const app of ["portal", "billing"]) {
    const dir = "applications/" + app + "/";
    write(
      dir + "design.config.ts",
      "export default " + JSON.stringify({ id: app, title: app }),
    );
    write(
      dir + "tsconfig.json",
      JSON.stringify({
        compilerOptions: { moduleResolution: "Bundler", paths: { vue: [vue] } },
        include: ["screens/*.vue"],
      }),
    );
    write(
      dir + "screens/Invoice.vue",
      '<script setup lang="ts">defineProps<{ amount: number }>();</script><template><p /></template>',
    );
  }
  const project = designProject(root, "billing");
  assert.equal(project.components, ui);
  const contracts = appContracts(project);
  const file = (app: string) =>
    join(root, "applications", app, "screens/Invoice.vue");
  assert.equal(await contracts.read(file("portal")), undefined);
  const contract = await contracts.read(file("billing"));
  assert.deepEqual(
    contract?.props.map(({ name }) => name),
    ["amount"],
  );
});
