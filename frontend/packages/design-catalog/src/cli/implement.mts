import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";

import { json, prepareFiles, screenFiles } from "./scaffold.mts";
import { workspace } from "./workspace.mts";
import { readDecisionMetadata } from "../decision.mts";
import {
  captureDesignBase,
  changesDiff,
  withDesignWrite,
} from "../designWrite.mts";
import type { DesignPublication } from "../model.ts";
import { designProject, projectCatalog } from "../project-catalog.mts";
import { sourceFile } from "../resources.mts";
import { renderPage } from "../shell.mts";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    component: { type: "boolean" },
    source: { type: "string" },
    "active-route": { type: "string" },
    "dry-run": { type: "boolean" },
    expected: { type: "string" },
  },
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
const dependencies = [join(project, "design-system/tokens.css")];
const expectedFor = captureDesignBase(root, id, dependencies);
const publication: DesignPublication & {
  artifacts: Record<string, { activeRoute?: string }>;
} = JSON.parse(readFileSync(join(project, "publish.json"), "utf8"));
const item = publication.artifacts[slug];
if (!item) {
  throw new Error("Сначала выполните design:publish для " + slug);
}
const decision = readDecisionMetadata(
  join(project, "prototypes", slug),
  item.entry,
);
if (decision.version !== item.version) {
  throw new Error("Обновите решение и повторите design:publish");
}
const group = (values.component ? "components/" : "screens/") + slug;
if (
  projectCatalog(root, id).sections.some((s) =>
    s.items.some((i) => i.group === group && !i.automatic),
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
const shell = designProject(root, id).config.shell;
const explicit = values["active-route"];
const metadata = decision.activeRoute ?? item.activeRoute;
let activeRoute: string | undefined;
if (values.component && (explicit !== undefined || metadata !== undefined)) {
  throw new Error("Раздел навигации несовместим с --component");
}
if (!values.component) {
  if (
    explicit === undefined &&
    decision.activeRoute !== undefined &&
    item.activeRoute !== undefined &&
    decision.activeRoute !== item.activeRoute
  ) {
    throw new Error(
      "Разделы в DECISION.md и publish.json расходятся. Укажите --active-route.",
    );
  }
  const links = [...new Set(shell?.navigation.links.map(({ to }) => to))];
  const match = links.filter(
    (to) => to.split("/").filter(Boolean).at(-1) === slug,
  );
  const chosen =
    explicit ?? metadata ?? (match.length === 1 ? match[0] : undefined);
  if (chosen === "none") {
    activeRoute = undefined;
  } else if (chosen !== undefined) {
    if (!links.includes(chosen)) {
      throw new Error(
        "Раздел " +
          chosen +
          " отсутствует в навигации. Варианты: " +
          [...links, "none"].join(", "),
      );
    }
    activeRoute = chosen;
  } else if (shell) {
    const choices = [...links, "none"];
    const menu = choices
      .map(
        (to, index) =>
          `${index + 1}. ${to === "none" ? "Без общей оболочки" : to} — pnpm design:implement ${slug} --active-route ${to}`,
      )
      .join("\n");
    if (!process.stdin.isTTY || !process.stdout.isTTY || process.env.CI) {
      throw new Error("Выберите раздел навигации:\n" + menu);
    }
    const input = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    try {
      const answer = Number(await input.question(menu + "\nНомер варианта: "));
      const selected = choices[answer - 1];
      if (!selected) {
        throw new Error("Не выбрали раздел навигации");
      }
      activeRoute = selected === "none" ? undefined : selected;
    } finally {
      input.close();
    }
  }
}
if (activeRoute && shell) {
  for (const artifact of Object.values(artifacts)) {
    renderPage(project, artifact, artifact, activeRoute, [], shell.navigation);
  }
}
const result = screenFiles(
  directory,
  slug,
  item.title ?? slug,
  !!values.component,
  artifacts,
  labels,
  values.source,
  false,
  activeRoute,
);
const prepared = await prepareFiles(directory, result);
const payload = { operation: "implement", files: prepared.files };
const expected = expectedFor(payload);
if (values["dry-run"]) {
  const changes = Object.entries(prepared.files).map(([file, body]) => {
    const path = relative(root, join(directory, file)).replaceAll("\\", "/");
    return { path, diff: changesDiff(path, undefined, body) };
  });
  process.stdout.write(
    json({
      expected,
      activeRoute: activeRoute ?? "none",
      files: changes.map((item) => item.path),
      diff: changes.map((item) => item.diff).join("\n"),
    }),
  );
} else {
  withDesignWrite(
    root,
    id,
    payload,
    values.expected ?? expected,
    prepared.write,
    dependencies,
  );
  console.log("Раздел навигации — " + (activeRoute ?? "без общей оболочки"));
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
}
