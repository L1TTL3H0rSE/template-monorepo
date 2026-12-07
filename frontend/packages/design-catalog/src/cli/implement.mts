import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { createFiles, screenFiles } from "./scaffold.mts";
import { workspace } from "./workspace.mts";
import { readDecision } from "../decision.mts";
import type { DesignPublication } from "../model.ts";
import { projectCatalog } from "../project-catalog.mts";
import { sourceFile } from "../resources.mts";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { component: { type: "boolean" }, source: { type: "string" } },
});
const [slug] = positionals;
if (
  !slug ||
  positionals.length !== 1 ||
  !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(slug)
) {
  throw new Error("Укажите имя утверждённого макета");
}
const { root, directory, project, id } = workspace(process.cwd());
if (id === "components") {
  throw new Error("Для реализации выберите приложение");
}
const publication: DesignPublication = JSON.parse(
  readFileSync(join(project, "publish.json"), "utf8"),
);
const item = publication.artifacts[slug];
if (!item) {
  throw new Error("Сначала выполните design:publish для " + slug);
}
if (
  readDecision(join(project, "prototypes", slug), item.entry) !== item.version
) {
  throw new Error("Обновите решение и повторите design:publish");
}
const group = (values.component ? "components/" : "screens/") + slug;
if (
  projectCatalog(root).sections.some((s) =>
    s.items.some((i) => i.group === group),
  )
) {
  throw new Error("Группа уже существует: " + group);
}
const files = item.states ?? { default: item.entry };
const labels: Record<string, string> = {};
const artifacts: Record<string, string> = {};
for (const [state, file] of Object.entries(files)) {
  if (
    !/^[a-z0-9][a-z0-9-]*$/u.test(state) ||
    ![item.entry, ...item.files, ...(item.variantFiles ?? [])].includes(file)
  ) {
    throw new Error("Проверьте публикацию состояния " + state);
  }
  const path = "prototypes/" + slug + "/" + file;
  sourceFile(project, path);
  labels[state] = item.labels?.[state] ?? state;
  artifacts[state] = path;
}
if (!Object.keys(labels).length) {
  throw new Error("Отсутствуют сценарии");
}
const result = screenFiles(
  directory,
  slug,
  item.title ?? slug,
  !!values.component,
  artifacts,
  labels,
  values.source,
);
await createFiles(directory, result);
console.log(
  Object.keys(result).join("\n") +
    "\nЗаполните фикстуры и реализацию для " +
    Object.keys(labels).join(", ") +
    ". Проверка: pnpm check --app " +
    id +
    "\nСравнение в витрине: #frame=" +
    group +
    "/" +
    Object.keys(labels)[0] +
    "&compare=1",
);
