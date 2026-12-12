import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";

export function elementFixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "design-element-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (file: string, content: string) => {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    return path;
  };
  write(
    "design.workspace.json",
    JSON.stringify({ version: 1, components: "packages/ui" }),
  );
  write("packages/ui/package.json", '{"name":"@fixture/ui"}');
  const tokens = write(
    "packages/ui/src/design-tokens.json",
    JSON.stringify({
      breakpoints: {
        tablet: { $value: { value: 768, unit: "px" } },
        tablet_large: { $value: { value: 1060, unit: "px" } },
      },
      spacing: {
        "04": { $value: { value: 0.5, unit: "rem" } },
        "06": { $value: { value: 1, unit: "rem" } },
      },
    }),
  );
  const file = "prototypes/orders/index.html";
  const app = "applications/shop/";
  write(app + "design.config.ts", 'export default {id:"shop",title:"Магазин"}');
  write(app + "opendesign/publish.json", '{"catalog":[],"artifacts":{}}');
  write(
    app + "design/frames/Orders.frames.ts",
    "export default " +
      JSON.stringify({
        group: "screens/orders",
        source: "../../screens/Orders.vue",
        section: "screens",
        title: "Заказы",
        description: "",
        order: 0,
        states: { list: "Список", empty: "Пусто" },
        artifactScenarios: { file, states: ["list", "empty"] },
      }),
  );
  const vue = write(
    app + "screens/Orders.vue",
    `<template>
    <button v-design-frame="{ element:'create-order' }">Создать</button>
  </template><style>.order { padding: var(--spacing-06); }</style>`,
  );
  const html = write(
    app + "opendesign/" + file,
    `<!doctype html>
<html lang="ru" data-design-entry="list">
<head>
  <style>:root{--spacing-04:0.5rem;--spacing-06:1rem}button{padding:var(--spacing-04)}</style>
  <script>document.documentElement.dataset.designEntry=new URLSearchParams(location.search).get("state")||"list"</script>
</head>
<body>
  <button data-design-element="create-order">Создать</button>
  <button data-design-element="edit-order">Править</button>
</body>
</html>`,
  );
  const target = {
    kind: "element",
    frame: "screens/orders/list",
    entry: "list",
    marker: "create-order",
  };
  const change = {
    ...target,
    scope: "state",
    property: "padding-inline-start",
    token: "spacing-06",
  };
  return { root, vue, tokens, html, target, change, write };
}
