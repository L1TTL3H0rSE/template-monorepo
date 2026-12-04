import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { compileString } from "sass-embedded";
import ts from "typescript";
import { createChecker } from "vue-component-meta";

import { components } from "./component-contracts.mts";
import { tokenCatalog } from "./generate-tokens.mts";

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
for (const file of componentFiles) {
  const name = file.slice(0, -4);
  const contract = components[name];
  assert.ok(
    contract,
    `Добавьте описание HTML-контракта для ${name} в component-contracts.mts`,
  );
  const sfc = readFileSync(new URL(file, source), "utf8");
  const meta = checker.getComponentMeta(fileURLToPath(new URL(file, source)));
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

  for (const style of sfc.matchAll(
    /<style lang="scss">([\s\S]*?)<\/style>/gu,
  )) {
    styles.push(compile('@use "api" as *;\n' + style[1]!));
  }

  const { states, slots: _slots, example: _example, ...metadata } = contract;
  catalog.push({
    id: id(name),
    name,
    props,
    slots,
    events,
    ...metadata,
    states: Object.keys(states).map((state) => ({
      id: state,
      url: `components.html#${id(name)}-${state}`,
    })),
  });
  sections.push(
    `<section aria-labelledby="${id(name)}">\n<h2 id="${id(name)}">${name}</h2>\n` +
      `<p>${escape(metadata.behavior)}</p>\n` +
      Object.entries(states)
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
  <script>
    document.querySelectorAll("[data-open-dialog]").forEach((button) => {
      button.addEventListener("click", () => document.getElementById(button.dataset.openDialog).showModal());
    });
    document.querySelector("#sample-name").addEventListener("input", (event) => {
      const field = event.target;
      field.closest(".text-field").removeAttribute("invalid");
      field.removeAttribute("aria-invalid");
      field.setAttribute("aria-describedby", "sample-name-instruction");
      document.querySelector("#sample-name-error").hidden = true;
    });
  </script>
</body>
</html>
`;
writeFileSync(new URL("tokens.css", target), styles.join("\n\n") + "\n");
writeFileSync(new URL("components.html", target), html);
writeFileSync(
  new URL("catalog.json", target),
  JSON.stringify({ components: catalog, tokens: tokenCatalog }, null, 2) + "\n",
);
console.log(`design-system: подготовлено ${catalog.length} компонентов`);
