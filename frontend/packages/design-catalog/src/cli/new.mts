import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs, parseEnv } from "node:util";

import { workspace } from "./workspace.mts";
import { draftDecision } from "../decision.mts";
import { designEditorFileUrl } from "../urls.ts";

try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { title: { type: "string" }, component: { type: "boolean" } },
  });
  const [slug] = positionals;
  if (
    positionals.length !== 1 ||
    !slug ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(slug)
  ) {
    throw new Error(
      'Запуск из frontend: pnpm design:new orders [--title "Заказы"] [--component]. Имя папки — латинские буквы в нижнем регистре, цифры и дефис.',
    );
  }
  const title = (values.title?.trim() || slug)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  const content = values.component
    ? `  <main aria-label="Пример компонента">\n    <section aria-labelledby="title">\n      <h1 id="title">${title}</h1>\n    </section>\n  </main>`
    : `  <!-- page-content -->\n  <main>\n    <h1>${title}</h1>\n  </main>`;
  const html = `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <link rel="stylesheet" href="../../design-system/tokens.css">
</head>
<body>
${content}
</body>
</html>
`;
  const frontend = process.cwd();
  const parent = join(workspace(frontend).project, "prototypes");
  mkdirSync(parent, { recursive: true });
  if (realpathSync(parent) !== parent) {
    throw new Error("Каталог прототипов ведёт через ссылку: " + parent);
  }
  const dir = join(parent, slug);
  const envFile = workspace(frontend).env;
  const setting = existsSync(envFile)
    ? parseEnv(readFileSync(envFile, "utf8")).NUXT_PUBLIC_OPENDESIGN_PROJECT_URL
    : undefined;
  const draft = `prototypes/${slug}/index.html`;
  const editor = designEditorFileUrl(setting, draft);
  try {
    mkdirSync(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new Error(
        `Папка prototypes/${slug} уже существует. Выберите другое имя.`,
        { cause: error },
      );
    }
    throw error;
  }
  const file = join(dir, "index.html");
  try {
    writeFileSync(file, html, { flag: "wx" });
    writeFileSync(
      join(dir, "DECISION.md"),
      draftDecision(values.title?.trim() || slug),
      { flag: "wx" },
    );
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
  console.log(
    editor ? `Редактировать: ${editor}` : `В OpenDesign откройте ${draft}`,
  );
  console.log(`Превью: ${pathToFileURL(file).href}`);
  if (
    !existsSync(
      join(workspace(frontend).project, "design-system", "tokens.css"),
    )
  ) {
    console.log("Для стилей проекта запустите pnpm design:prepare.");
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
