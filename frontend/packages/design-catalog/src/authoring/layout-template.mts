import { readFileSync } from "node:fs";

import { compile } from "sass-embedded";
import ts from "typescript";

import type { Layout } from "./layouts.ts";

function text(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function button(label: string, attrs: string) {
  return `<button class="button" size="medium" ${attrs}><span class="button__label">${label}</span></button>`;
}

function form(layout: Layout) {
  const edit = `<form hidden data-composition="editor" data-composition-label="Форма редактирования">
        <h2 id="editor-title">Изменить название</h2>
        <label class="text-field" size="medium">
          <span class="text-field__label">Название</span>
          <input class="text-field__input" name="title" required maxlength="80" pattern=".*\\S.*">
        </label>
        <footer>
          ${button("Отмена", 'type="button" variant="text" color="secondary" data-cancel')}
          ${button("Сохранить", 'type="submit" color="primary"')}
        </footer>
      </form>`;
  if (layout === "inline") {
    return edit;
  }
  return `<dialog class="modal__window" aria-labelledby="editor-title"${layout === "drawer" ? " data-drawer" : ""}>
      ${edit}
    </dialog>`;
}

function directory(title: string, layout: Layout, component: boolean) {
  const edit = layout !== "search";
  const rows = ["Янтарь", "Северное сияние", "Маяк"].map(
    (label) =>
      `<tr><td>${label}</td>${edit ? "<td>" + button("Изменить", 'type="button" variant="text"') + "</td>" : ""}</tr>`,
  );
  return `<main class="directory" data-directory data-composition="directory" data-composition-label="Список с поиском"${component ? ' aria-label="Пример компонента"' : ""}>
    <header data-composition="filters" data-composition-label="Заголовок и фильтр">
      <h1>${title}</h1>
      <label class="text-field" size="medium">
        <span class="text-field__label">Поиск по названию</span>
        <input class="text-field__input" type="search" data-search placeholder="Например, Маяк" aria-controls="records">
      </label>
      <p role="status"></p>
    </header>
    <table id="records" data-composition="results" data-composition-label="Таблица результатов">
      <thead><tr><th scope="col">Название</th>${edit ? '<th scope="col">Действие</th>' : ""}</tr></thead>
      <tbody>
        ${rows.join("\n        ")}
      </tbody>
    </table>
    ${edit ? form(layout) : ""}
  </main>`;
}

let assets: { css: string; script: string } | undefined;

export function renderConcept(
  title: string,
  layout: Layout,
  component: boolean,
) {
  const heading = text(title);
  const marker = component ? "" : "  <!-- page-content -->\n";
  const blank = layout === "blank";
  if (!blank && !assets) {
    assets = {
      css: compile(import.meta.dirname + "/layout-template.scss", {
        charset: false,
      }).css,
      script: ts.transpileModule(
        readFileSync(new URL("./layout-template.ts", import.meta.url), "utf8"),
        {
          compilerOptions: {
            target: ts.ScriptTarget.ES2022,
            module: ts.ModuleKind.None,
          },
        },
      ).outputText,
    };
  }
  const main = blank
    ? `<main${component ? ' aria-label="Пример компонента"' : ""}>\n    <h1>${heading}</h1>\n  </main>`
    : directory(heading, layout, component);

  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${heading}</title>
  <link rel="stylesheet" href="../../design-system/tokens.css">
${blank ? "" : "  <style>\n" + assets!.css + "\n  </style>\n"}</head>
<body>
${marker}  ${main}
${blank ? "" : "  <script>\n(() => {\n" + assets!.script + "})();\n  </script>\n"}</body>
</html>
`;
}
