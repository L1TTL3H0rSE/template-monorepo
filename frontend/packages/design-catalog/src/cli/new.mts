import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs, parseEnv } from "node:util";

import { workspace } from "./workspace.mts";
import { prepareConcept } from "../authoring/concepts.mts";
import { concepts } from "../authoring/layouts.ts";
import { designEditorFileUrl } from "../urls.ts";

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      title: { type: "string" },
      brief: { type: "string" },
      component: { type: "boolean" },
      layouts: { type: "string" },
      concepts: { type: "boolean" },
      library: { type: "boolean" },
      from: { type: "string" },
      use: { type: "string", multiple: true },
      append: { type: "string", multiple: true },
      "dry-run": { type: "boolean" },
      expected: { type: "string" },
      json: { type: "boolean" },
    },
  });
  const [slug] = positionals;
  if (values.library) {
    if (
      positionals.length ||
      Object.keys(values).some((key) => !["library", "json"].includes(key))
    ) {
      throw new Error(
        "Для списка композиций выполните design:new --library без имени нового макета.",
      );
    }
    const selected = workspace(process.cwd());
    const { compositionLibrary } = await import("../authoring/library.mts");
    const library = compositionLibrary(selected.root, selected.id);
    if (values.json) {
      console.log(JSON.stringify(library));
    } else {
      for (const { file, parts } of library.entries) {
        for (const { part, label } of parts) {
          console.log(file + "#" + part + "  " + label);
        }
      }
      if (!library.entries.length) {
        console.log(
          "Отметьте части макета атрибутом data-composition или создайте примеры через --concepts.",
        );
      }
      for (const file of library.skipped) {
        console.warn("Пропущен исходник больше 2 МиБ — " + file);
      }
    }
    return;
  }
  if (
    positionals.length !== 1 ||
    !slug ||
    (values.layouts && values.concepts)
  ) {
    throw new Error(
      'Запуск из frontend: pnpm design:new orders [--title "Заказы"] [--component] [--concepts | --layouts search,dialog | --from prototypes/orders/index.html].',
    );
  }
  const selected = workspace(process.cwd());
  const setting = existsSync(selected.env)
    ? parseEnv(readFileSync(selected.env, "utf8"))
        .NUXT_PUBLIC_OPENDESIGN_PROJECT_URL
    : undefined;
  const draft = prepareConcept(selected, {
    kind: "concept",
    operation: "prepare",
    slug,
    title: values.title?.trim() || slug,
    brief: values.brief,
    component: values.component,
    from: values.from,
    parts: (["use", "append"] as const).flatMap((op) =>
      (values[op] ?? []).map((spec) => {
        const [file, part, excess] = spec.split("#");
        if (!file || !part || excess !== undefined) {
          throw new Error(
            "Укажите композицию в виде prototypes/example/index.html#editor.",
          );
        }
        return { file, part, append: op === "append" };
      }),
    ),
    layouts: values.concepts ? concepts : values.layouts?.split(","),
  });
  const links = draft.result.entries.map((file) => ({
    file,
    preview: pathToFileURL(join(selected.project, file)).href,
    editor: designEditorFileUrl(setting, file),
  }));
  if (values["dry-run"]) {
    console.log(JSON.stringify({ ...draft.result, links, diff: draft.diff() }));
  } else {
    const saved = draft.save(values.expected ?? draft.result.expected);
    if (values.json) {
      console.log(JSON.stringify({ ...saved, links }));
    } else {
      if (saved.warning) {
        console.warn(saved.warning);
      }
      for (const { file, preview, editor } of links) {
        console.log(
          editor ? "Редактировать: " + editor : "В OpenDesign откройте " + file,
        );
        console.log("Превью: " + preview);
      }
      if (!existsSync(join(selected.project, "design-system", "tokens.css"))) {
        console.log("Для стилей проекта запустите pnpm design:prepare.");
      }
    }
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
