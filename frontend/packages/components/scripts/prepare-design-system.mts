import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";

import { discoverFrames } from "@starter/design-catalog/discover";
import { compileString } from "sass-embedded";
import ts from "typescript";
import { parse } from "vue/compiler-sfc";
import { createChecker } from "vue-component-meta";

import { components } from "./component-contracts.mts";
import { tokenCatalog, writeChanged } from "./generate-tokens.mts";

const source = new URL("../src/components/", import.meta.url);
const target = new URL("../../../opendesign/design-system/", import.meta.url);
const loadPaths = [
  fileURLToPath(new URL("../src/assets/scss/", import.meta.url)),
];
const componentFiles = readdirSync(source)
  .filter(
    (name) =>
      name.endsWith(".vue") &&
      !name.endsWith(".frame.vue") &&
      !name.startsWith("_"),
  )
  .sort();
const checker = createChecker(
  fileURLToPath(new URL("../tsconfig.json", import.meta.url)),
);
const banner = "Сгенерировано командой pnpm design:prepare.";
const escape = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const id = (name: string) =>
  name.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase();
const compile = (scss: string) => compileString(scss, { loadPaths }).css;
const styles = [
  "/* " + banner + " */",
  compile('@use "global"; @use "typography-classes"; @use "html-responsive";'),
  `dialog.modal__window:not([open]) { display: none; }
dialog.modal__window {
  --modal-width: var(--modal-width-medium);
  max-height: calc(100% - var(--spacing-09));
  width: calc(100% - var(--spacing-09));
  border: 0;
  color: var(--text-primary-color);
}
dialog.modal__window[size="small"] { --modal-width: var(--modal-width-small); }
dialog.modal__window[size="large"] { --modal-width: var(--modal-width-large); }
dialog.modal__window::backdrop { background: var(--background-blackout-color); backdrop-filter: blur(2px); }
dialog.modal__window > form { display: grid; gap: var(--spacing-06); }
html:has(dialog.modal__window[open]) { overflow: hidden; }`,
];
const catalog = [];
const sections = [];
const project = new URL("../", target);
const frameGroups = discoverFrames([fileURLToPath(source)]);
for (const file of componentFiles) {
  const name = file.slice(0, -4);
  const contract = components[name];
  assert.ok(
    contract,
    `Добавьте описание HTML-контракта для ${name} в component-contracts.mts`,
  );
  const url = new URL(file, source);
  const { descriptor, errors } = parse(readFileSync(url, "utf8"), {
    filename: file,
  });
  assert.equal(errors.length, 0, `${file}: ${errors.join("\n")}`);
  const meta = checker.getComponentMeta(fileURLToPath(url));
  const props = meta.props
    .filter((property) => !property.global)
    .map((property) => {
      const {
        name,
        type,
        required,
        description,
        default: defaultValue,
      } = property;
      const typeObject = property.getTypeObject();
      const members = (
        typeObject.isUnion() ? typeObject.types : [typeObject]
      ).filter(
        (member) =>
          !(member.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)),
      );
      const options = members.every(
        (member) => member.isStringLiteral() || member.isNumberLiteral(),
      )
        ? members.map((member) => member.value)
        : [];
      let kind: "enum" | "boolean" | "string" | "number" | undefined;
      if (options.length) {
        kind = "enum";
      } else if (
        members.length &&
        members.every((member) => member.flags & ts.TypeFlags.BooleanLike)
      ) {
        kind = "boolean";
      } else if (
        members.length === 1 &&
        members[0]!.flags & ts.TypeFlags.String
      ) {
        kind = "string";
      } else if (
        members.length === 1 &&
        members[0]!.flags & ts.TypeFlags.Number
      ) {
        kind = "number";
      }
      let initial = contract.example?.props?.[name];
      if (initial === undefined && defaultValue !== undefined) {
        if (kind === "string" || kind === "enum") {
          const defaultText = defaultValue.replace(/^["']|["']$/g, "");
          initial =
            kind === "string"
              ? defaultText
              : options.find((option) => String(option) === defaultText);
        } else if (kind === "boolean") {
          initial = defaultValue === "true";
        } else if (kind === "number") {
          initial = Number(defaultValue);
        }
      }
      return {
        name,
        type,
        required,
        description,
        default: defaultValue,
        control: kind && { kind, options, initial },
      };
    });
  const slots = meta.slots.map(({ name, type, description }) => ({
    name,
    type,
    description: contract.slots[name] ?? description,
    initial: contract.example?.slots?.[name],
  }));
  const events = meta.events.map(({ name, type, signature, description }) => ({
    name,
    type,
    signature,
    description,
  }));

  for (const style of descriptor.styles) {
    assert.ok(
      !style.scoped &&
        !style.module &&
        !style.src &&
        (!style.lang || ["css", "scss"].includes(style.lang)),
      `${file}: HTML-каталог поддерживает встроенные глобальные блоки CSS и SCSS.`,
    );
    styles.push(
      style.lang === "scss"
        ? compile('@use "api" as *;\n' + style.content)
        : style.content.trim(),
    );
  }

  const { slots: _slots, example: _example, ...metadata } = contract;
  const scenarios = frameGroups.find(
    ({ primitive }) => primitive === name,
  )?.artifactScenarios;
  assert.ok(scenarios, `${name}: укажите HTML-страницу в artifactScenarios.`);
  const sampleUrl = new URL(scenarios.file, project);
  const document = `<template>${readFileSync(sampleUrl, "utf8")}</template>`;
  const samples = parse(document, { filename: scenarios.file });
  assert.equal(
    samples.errors.length,
    0,
    `${scenarios.file}: ${samples.errors.join("\n")}`,
  );
  const elementsInDocument = [
    ...(samples.descriptor.template?.ast?.children ?? []),
  ];
  const states = new Map<string, string>();
  const registered = new Set(scenarios.states);
  for (const element of elementsInDocument) {
    if (!("tag" in element)) {
      continue;
    }
    if (element.tag !== "template") {
      elementsInDocument.push(...element.children);
      continue;
    }
    const marker = element.props.find(
      (property) => property.name === "data-state",
    );
    if (!marker || !("value" in marker)) {
      continue;
    }
    const state = marker.value?.content;
    assert.ok(
      state && /^[\w-]+$/u.test(state) && !states.has(state),
      `${scenarios.file}: некорректный или повторный data-state="${state ?? ""}".`,
    );
    if (
      element.props.some((property) => property.name === "data-gallery-only")
    ) {
      assert.ok(
        !registered.has(state),
        `${scenarios.file}: уберите data-gallery-only у зарегистрированного сценария "${state}".`,
      );
    } else {
      assert.ok(
        registered.has(state),
        `${scenarios.file}: зарегистрируйте состояние "${state}" в artifactScenarios файла *.frames.ts.`,
      );
    }
    const start: number | undefined = element.children[0]?.loc.start.offset;
    const end = element.children.at(-1)?.loc.end.offset;
    assert.ok(
      start !== undefined && end !== undefined,
      `${scenarios.file}: HTML-пример ${state} пуст.`,
    );
    let markup = document.slice(start, end);
    const links: { from: number; to: number; text: string }[] = [];
    const nodes = [...element.children];
    const elements: { tag: string; attributes: Map<string, string> }[] = [];
    for (const node of nodes) {
      if ("tag" in node) {
        nodes.push(...node.children);
        const attributes = new Map<string, string>();
        for (const property of node.props) {
          if ("value" in property && property.value) {
            const { content, loc } = property.value;
            attributes.set(property.name, content);
            if (
              ["href", "src", "poster"].includes(property.name) &&
              content.trim() &&
              !/^(?:[\w+.-]+:|[#/])/u.test(content.trim())
            ) {
              const asset = new URL(
                content,
                "https://design.invalid/" + scenarios.file,
              );
              const link =
                posix.relative("/design-system", asset.pathname) +
                asset.search +
                asset.hash;
              links.push({
                from: loc.start.offset - start,
                to: loc.end.offset - start,
                text: '"' + escape(link).replaceAll('"', "&quot;") + '"',
              });
            }
          }
        }
        elements.push({ tag: node.tag, attributes });
      }
    }
    for (const { from, to, text } of links.sort((a, b) => b.from - a.from)) {
      markup = markup.slice(0, from) + text + markup.slice(to);
    }
    states.set(state, markup);
    const targets = new Map(
      elements.map(({ tag, attributes }) => [attributes.get("id"), tag]),
    );
    for (const { attributes } of elements) {
      for (const attribute of [
        "for",
        "aria-describedby",
        "aria-labelledby",
        "data-open-dialog",
        "data-clear-error",
      ]) {
        for (const id of attributes.get(attribute)?.split(/\s+/u) ?? []) {
          assert.ok(
            targets.has(id),
            `${name}/${state}: ${attribute} ссылается на отсутствующий #${id}`,
          );
          if (attribute === "data-open-dialog") {
            assert.equal(
              targets.get(id),
              "dialog",
              `${name}/${state}: #${id} должен быть диалогом.`,
            );
          }
          if (attribute === "data-clear-error") {
            assert.ok(
              attributes.get("aria-describedby")?.split(/\s+/u).includes(id),
              `${name}/${state}: добавьте #${id} в aria-describedby поля.`,
            );
          }
        }
      }
    }
    if (name === "TextField" && state === "invalid") {
      assert.ok(
        elements.some(({ attributes }) => attributes.has("data-clear-error")),
        "TextField/invalid: укажите ошибку, которую нужно скрыть после ввода.",
      );
    }
  }
  for (const state of scenarios.states) {
    assert.ok(
      states.has(state),
      `${name}/${state}: отсутствует авторский HTML-пример.`,
    );
  }
  catalog.push({
    id: id(name),
    name,
    props,
    slots,
    events,
    ...metadata,
    states: [...states.keys()].map((state) => ({
      id: state,
      url: `components.html#${id(name)}-${state}`,
    })),
  });
  sections.push(
    `<section aria-labelledby="${id(name)}">\n<h2 id="${id(name)}">${name}</h2>\n` +
      `<p>${escape(metadata.behavior)}</p>\n` +
      [...states]
        .map(
          ([state, snippet]) =>
            `<h3 id="${id(name)}-${state}">${escape(state)}</h3>\n<div class="sample">${snippet}</div>\n` +
            `<details><summary>Разметка</summary><pre><code>${escape(snippet)}</code></pre></details>`,
        )
        .join("\n") +
      "\n</section>",
  );
}
assert.equal(
  catalog.length,
  Object.keys(components).length,
  "Есть описания для отсутствующих компонентов",
);

const html = `<!doctype html>
<!-- ${banner} -->
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Компоненты Starter</title>
  <link rel="stylesheet" href="tokens.css">
  <style>
    main { padding-block: var(--spacing-08); }
    section { border-block-start: 1px solid var(--divider-default-color); margin-block-start: var(--spacing-08); }
    .sample { padding: var(--spacing-06); background: var(--background-light-color); border-radius: var(--radius-medium); }
    pre { overflow-x: auto; }
  </style>
</head>
<body>
  <main class="container">
    <h1>Компоненты Starter</h1>
    <p><a href="catalog.json">Контракты, props и токены в JSON</a></p>
    ${sections.join("\n    ")}
  </main>
  <script src="samples.js"></script>
</body>
</html>
`;
writeChanged(new URL("tokens.css", target), styles.join("\n\n") + "\n");
writeChanged(new URL("components.html", target), html);
writeChanged(
  new URL("catalog.json", target),
  JSON.stringify({ components: catalog, tokens: tokenCatalog }, null, 2) + "\n",
);
console.log(`design-system: подготовлено ${catalog.length} компонентов`);
