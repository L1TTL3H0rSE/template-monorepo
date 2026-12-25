import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";

import { componentContracts } from "@starter/design-catalog/component-contracts";
import { discoverFrames } from "@starter/design-catalog/discover";
import { componentId } from "@starter/design-catalog/model";
import { compile, compileString } from "sass-embedded";
import ts from "typescript";
import { parse } from "vue/compiler-sfc";

import { tokenCatalog, writeChanged } from "./generate-tokens.mts";

const source = new URL("../src/components/", import.meta.url);
const target = new URL("../../../opendesign/design-system/", import.meta.url);
const loadPaths = [
  fileURLToPath(new URL("../src/assets/scss/", import.meta.url)),
];
const banner = "Сгенерировано командой pnpm design:prepare.";
const escape = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const id = componentId;
const assets = new URL("./design-system/", import.meta.url);
const compileStylesheet = (file: string) =>
  compile(fileURLToPath(new URL(file, assets)), { loadPaths }).css;
// Черновой образец берёт вид из SFC, поэтому расхождение с Vue на нём не видно.
// Согласованному примитиву нужен собственный файл в design-system/primitives.
function componentStyles(file: string) {
  const { descriptor, errors } = parse(
    readFileSync(new URL(file, source), "utf8"),
    { filename: file },
  );
  assert.equal(errors.length, 0, `${file}: ${errors.join("\n")}`);
  return descriptor.styles.map((style) => {
    assert.ok(
      !style.scoped &&
        !style.module &&
        !style.src &&
        (!style.lang || ["css", "scss"].includes(style.lang)),
      `${file}: HTML-каталог поддерживает встроенные глобальные блоки CSS и SCSS.`,
    );
    return style.lang === "scss"
      ? compileString('@use "api" as *;\n' + style.content, { loadPaths }).css
      : style.content.trim();
  });
}
const styles = ["/* " + banner + " */", compileStylesheet("tokens.scss")];
const catalog = [];
const sections = [];
const project = new URL("../", target);
const frameGroups = discoverFrames(
  [fileURLToPath(new URL("../design/frames/", import.meta.url))],
  [],
  false,
);
const publication = JSON.parse(
  readFileSync(new URL("publish.json", project), "utf8"),
) as { catalog: string[] };
const contracts = componentContracts(
  fileURLToPath(source),
  fileURLToPath(new URL("../tsconfig.json", import.meta.url)),
);
const { name: componentPackage } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as { name: string };
const local = contracts.map(
  ({ name, contract, props, slots, events, models, diagnostics }) => {
    const { slots: _slots, example: _example, ...metadata } = contract ?? {};
    return {
      id: id(name),
      name,
      props,
      slots,
      events,
      models,
      diagnostics,
      ...metadata,
    };
  },
);
for (const {
  name,
  contract,
  props,
  slots,
  events,
  models,
  diagnostics,
} of contracts) {
  const scenarios = frameGroups.find(
    ({ primitive }) => primitive === name,
  )?.artifactScenarios;
  if (!scenarios || !publication.catalog.includes(scenarios.file)) {
    continue;
  }
  if (diagnostics?.length) {
    throw new Error(diagnostics.join("\n"));
  }
  const reference = `primitives/${id(name)}.scss`;
  styles.push(
    ...(existsSync(new URL(reference, assets))
      ? [compileStylesheet(reference)]
      : componentStyles(name + ".vue")),
  );

  const { slots: _slots, example: _example, ...metadata } = contract ?? {};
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
    ...(models.length ? { models } : {}),
    ...metadata,
    states: [...states.keys()].map((state) => ({
      id: state,
      url: `components.html#${id(name)}-${state}`,
    })),
  });
  sections.push(
    `<section aria-labelledby="${id(name)}">\n<h2 id="${id(name)}">${name}</h2>\n` +
      `<p>${escape(metadata.behavior ?? "")}</p>\n` +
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
const html = `<!doctype html>
<!-- ${banner} -->
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Компоненты Starter</title>
  <link rel="stylesheet" href="tokens.css">
  <style>
${compileStylesheet("gallery.scss")}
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
const samples = ts.transpileModule(
  readFileSync(new URL("samples.ts", assets), "utf8"),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.None,
      newLine: ts.NewLineKind.LineFeed,
    },
  },
);
writeChanged(
  new URL("samples.js", target),
  "// " + banner + "\n" + samples.outputText,
);
writeChanged(new URL("tokens.css", target), styles.join("\n\n") + "\n");
writeChanged(new URL("components.html", target), html);
writeChanged(
  new URL("catalog.json", target),
  JSON.stringify(
    { componentPackage, components: catalog, tokens: tokenCatalog },
    null,
    2,
  ) + "\n",
);
const cache = new URL("../../../.cache/", import.meta.url);
mkdirSync(cache, { recursive: true });
writeChanged(
  new URL("design-system.catalog.json", cache),
  JSON.stringify(
    { componentPackage, components: local, tokens: tokenCatalog },
    null,
    2,
  ) + "\n",
);
console.log(`design-system: подготовлено ${catalog.length} компонентов`);
