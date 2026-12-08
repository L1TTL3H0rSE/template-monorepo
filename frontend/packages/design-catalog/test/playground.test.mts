import assert from "node:assert/strict";
import { test } from "node:test";

import { compileScript, compileTemplate, parse } from "vue/compiler-sfc";

import {
  matrixVariants,
  playgroundBaseline,
  playgroundContract,
  playgroundDemo,
  playgroundModels,
  playgroundSnippet,
  validatePlayground,
  type ComponentContract,
} from "../src/playground.ts";
import { experimentKey, readExperiment } from "../src/playgroundExperiment.ts";

const tabs: ComponentContract = {
  id: "tabs",
  name: "Tabs",
  componentPackage: "@digiversity/components",
  props: [
    { name: "items", type: "Item[]" },
    { name: "selected", type: "number[]" },
    { name: "viewMode", control: { kind: "enum", options: ["basic", "card"] } },
    { name: "disabled", control: { kind: "boolean", options: [] } },
    { name: "href", control: { kind: "string", options: [] } },
  ],
  events: [
    { name: "update:items" },
    { name: "update:selected" },
    { name: "update:view-mode" },
    { name: "update:viewMode" },
    { name: "change" },
  ],
  slots: [{ name: "default", description: "" }],
  example: { props: { viewMode: "basic", disabled: true, selected: [1] } },
  matrix: {
    excluded: [
      {
        match: { viewMode: "card", disabled: true },
        reason: "Фикстура недоступна",
      },
    ],
  },
};

test("семантические редакторы проверяют значения по контракту", () => {
  const contract: ComponentContract = {
    id: "semantic",
    name: "Semantic",
    props: [
      { name: "date", editor: { kind: "date" } },
      { name: "color", editor: { kind: "color" } },
      { name: "progress", editor: { kind: "range", minimum: 0, maximum: 100 } },
      { name: "token", editor: { kind: "token", options: ["primary"] } },
    ],
    slots: [],
  };
  const valid = {
    date: "2024-02-29",
    color: "#007faa",
    progress: 0,
    token: "primary",
  };
  assert.deepEqual(validatePlayground(contract, valid).values, valid);
  const invalid = {
    date: "2025-02-29",
    color: "red",
    progress: 101,
    token: "unknown",
  };
  assert.deepEqual(
    Object.keys(validatePlayground(contract, invalid).errors),
    Object.keys(invalid),
  );
  const property = { name: "selected", type: "number[]" };
  const demo = playgroundDemo(property);
  assert.deepEqual(demo, playgroundDemo(property));
  assert.ok(Array.isArray(demo) && typeof demo[0] === "number");
});

test("Tabs: именованные модели, JSON и рабочий пример Vue", () => {
  const baseline = playgroundBaseline(tabs, {
    props: { disabled: false, selected: [] },
  });
  assert.deepEqual(baseline.values, {
    viewMode: "basic",
    disabled: false,
    selected: [],
  });
  assert.deepEqual(
    [...playgroundModels(tabs).keys()],
    ["items", "selected", "viewMode"],
  );
  const values = {
    ...baseline.values,
    items: [{ id: 2, label: '</script><img src="x">' }],
    selected: [2],
  };
  const source = playgroundSnippet(
    "Tabs",
    values,
    { default: '{{ "x" }} & </template>' },
    tabs,
  );
  assert.match(source, /v-model:items=/);
  assert.match(source, /v-model:selected=/);
  assert.match(source, /v-model:view-mode=/);
  assert.equal(source.match(/<\/script>/gu)?.length, 1);
  const { descriptor, errors } = parse(source);
  assert.deepEqual(errors, []);
  const script = compileScript(descriptor, { id: "tabs-example" });
  assert.match(
    script.content,
    /import \{ Tabs \} from "@digiversity\/components"/u,
  );
  assert.match(
    source,
    /подключите обработчики исходного примера для событий change/iu,
  );
  assert.doesNotMatch(source, /для событий update:/u);
  const template = compileTemplate({
    source: descriptor.template!.content,
    filename: "TabsExample.vue",
    id: "tabs-example",
  });
  assert.deepEqual(template.errors, []);
});

test("Vue-пример берёт имя пакета из каталога, старые метаданные не подставляют чужой импорт", async () => {
  const { componentPackage: _packageName, ...component } = tabs;
  for (const componentPackage of [
    "@consumer/ui",
    undefined,
    'broken"\nimport "unexpected"',
  ]) {
    const url = new URL(
      `data:application/json,${encodeURIComponent(JSON.stringify({ componentPackage, components: [component] }))}`,
    );
    const contract = await playgroundContract(url, "Tabs");
    assert.ok(contract);
    const source = playgroundSnippet("Tabs", { selected: [1] }, {}, contract);
    if (componentPackage === "@consumer/ui") {
      assert.match(source, /import \{ Tabs \} from "@consumer\/ui"/u);
    } else {
      assert.doesNotMatch(source, /import \{ Tabs \} from/u);
      assert.match(source, /Импортируйте Tabs из пакета компонентов/u);
    }
  }
});

test("проверка входных данных сохраняет корректные значения и путь ошибки", () => {
  const invalidTabs = validatePlayground(tabs, { items: {}, selected: ["1"] });
  assert.match(invalidTabs.errors.items!, /требуется массив/u);
  assert.match(invalidTabs.errors.selected!, /selected\[0\].*number/u);
  assert.deepEqual(invalidTabs.values, {});
  assert.deepEqual(
    validatePlayground(tabs, { items: [], selected: [0] }).values,
    { items: [], selected: [0] },
  );
  for (const href of [
    "javascript:alert(1)",
    "https:/",
    "//remote.test",
    "\\\\remote.test",
  ]) {
    assert.ok(validatePlayground(tabs, { href }).errors.href);
  }
  const result = validatePlayground(
    tabs,
    JSON.parse(
      '{"items":[{"constructor":1}],"selected":[],"disabled":false,"href":""}',
    ),
  );
  assert.match(result.errors.items!, /items\[0\]\.constructor/u);
  assert.deepEqual(result.values, { selected: [], disabled: false, href: "" });
});

test("оси и фильтры матрицы восстанавливаются вместе с совместимой частью пресета", () => {
  const identity = {
    project: "web",
    revision: "dev",
    frame: "components/tabs/primary",
  };
  const example = {
    ...identity,
    version: 1,
    revision: "old",
    values: { selected: [3], viewMode: "old-mode" },
    axes: ["viewMode", "disabled"],
    filters: { disabled: [true] },
  };
  const restored = readExperiment(JSON.stringify(example), identity, tabs);
  assert.notEqual(
    experimentKey(identity),
    experimentKey({ ...identity, project: "other" }),
  );
  assert.notEqual(
    experimentKey(identity),
    experimentKey({ ...identity, fixture: "empty" }),
  );
  assert.equal(restored.changedRevision, true);
  assert.ok(restored.errors.viewMode);
  assert.deepEqual(restored.values, { selected: [3] });
  const matrix = matrixVariants(tabs, restored.axes, restored.filters);
  assert.deepEqual(
    matrix.map(({ combination }) => combination),
    [
      { viewMode: "basic", disabled: true },
      { viewMode: "card", disabled: true },
    ],
  );
  assert.equal(matrix.filter(({ exclusion }) => !exclusion).length, 1);
});
