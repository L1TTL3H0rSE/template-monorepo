import {
  copyFileSync,
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  catalogData,
  publicationCatalog,
  type DesignPublication,
} from "../applications/web/design/catalog.ts";

export function exportDesign(frontend: string, slug?: string) {
  const root = realpathSync(frontend);
  const project = join(root, "opendesign");
  const manifest: DesignPublication = JSON.parse(
    readFileSync(join(project, "publish.json"), "utf8"),
  );
  const artifacts = Object.entries(manifest.artifacts).filter(
    ([name]) => slug === undefined || slug === name,
  );
  if (slug !== undefined && !artifacts.length) {
    throw new Error(
      `Артефакт «${slug}» отсутствует в opendesign/publish.json.`,
    );
  }
  const files = new Set(["design-system/tokens.css"]);
  let entry = "";
  for (const [name, artifact] of artifacts) {
    if (
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) ||
      !artifact.entry.endsWith(".html")
    ) {
      throw new Error(`Проверьте имя и HTML-файл артефакта «${name}».`);
    }
    entry = `prototypes/${name}/${artifact.entry}`;
    files.add(entry);
    for (const file of [...artifact.files, ...(artifact.variantFiles ?? [])]) {
      files.add(`prototypes/${name}/${file}`);
    }
  }
  if (slug === undefined) {
    files.add("index.html");
    for (const file of manifest.catalog) {
      files.add(file);
    }
    for (const file of globSync("opendesign-build/**/*", { cwd: project })) {
      if (statSync(join(project, file)).isFile()) {
        files.add(file.replaceAll("\\", "/"));
      }
    }
    for (const section of publicationCatalog(manifest).sections) {
      const targets = [
        ...(section.links ?? []).map((link) => link.href),
        ...section.items.flatMap((item) => [
          ...Object.values(item.frames),
          ...Object.values(item.artifacts ?? {}),
        ]),
      ];
      for (const target of targets) {
        if (!files.has(target)) {
          throw new Error(`В публикации отсутствует файл витрины: ${target}`);
        }
      }
    }
  }

  const output =
    slug === undefined
      ? join(root, "dist", "design")
      : join(root, "dist", "design-artifacts", slug);
  const parent = dirname(output);
  mkdirSync(parent, { recursive: true });
  if (realpathSync(parent) !== parent) {
    throw new Error(`Путь экспорта ведёт через ссылку: ${parent}`);
  }
  const staging = mkdtempSync(join(parent, ".design-export-"));
  const next = join(staging, "next");
  const previous = join(staging, "previous");
  try {
    for (const file of files) {
      const source = join(project, file);
      if (
        file
          .split("/")
          .some(
            (part) => !part || part.startsWith(".") || /[:\\]/u.test(part),
          ) ||
        realpathSync(source) !== source
      ) {
        throw new Error(`Нужен обычный файл внутри opendesign: ${file}`);
      }
      const destination = join(next, file);
      mkdirSync(dirname(destination), { recursive: true });
      if (file === "opendesign-build/catalog-data.js") {
        writeFileSync(destination, catalogData(manifest, false));
      } else {
        copyFileSync(source, destination);
      }
    }
    if (slug !== undefined) {
      const url = entry.split("/").map(encodeURIComponent).join("/");
      writeFileSync(
        join(next, "index.html"),
        `<!doctype html>
<html lang="ru"><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${url}">
<title>Просмотр прототипа</title><a href="${url}">Открыть прототип</a></html>
`,
      );
    }
    // Замена каталога целиком убирает снятые с публикации файлы.
    if (existsSync(output)) {
      renameSync(output, previous);
    }
    try {
      renameSync(next, output);
    } catch (error) {
      if (existsSync(previous) && !existsSync(output)) {
        renameSync(previous, output);
      }
      throw error;
    }
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  return output;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    if (process.argv.length > 3) {
      throw new Error("Запуск: pnpm design:export [имя-артефакта]");
    }
    console.log(
      `Каталог для публикации: ${exportDesign(join(import.meta.dirname, ".."), process.argv[2])}`,
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
