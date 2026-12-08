import { execFileSync } from "node:child_process";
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

import { workspace } from "./workspace.mts";
import { readDecision } from "../decision.mts";
import {
  catalogData,
  withPublication,
  type DesignPublication,
} from "../model.ts";
import { projectCatalog } from "../project-catalog.mts";
import { targetFiles } from "../references.ts";
import { sourceFile, validateResources } from "../resources.mts";
import { publishRevision } from "../revisions.mts";

export function exportDesign(
  frontend: string,
  slug?: string,
  listOnly = false,
) {
  const root = realpathSync(frontend);
  const { project, id } = workspace(root);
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
    if (artifact.version !== undefined) {
      const version = readDecision(
        join(project, "prototypes", name),
        artifact.entry,
      );
      if (version !== artifact.version) {
        throw new Error(
          `publish.json: версия «${name}» должна совпадать с DECISION.md (${version}).`,
        );
      }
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
    const catalog = projectCatalog(root, id);
    // Потерянная связь с опубликованным макетом не должна превращать пару в скрытый черновик.
    for (const section of catalog.sections) {
      for (const item of section.items) {
        for (const [key, file] of Object.entries(item.artifacts ?? {})) {
          const slug = /^prototypes\/([^/]+)\//u.exec(file)?.[1];
          if (
            slug &&
            Object.hasOwn(manifest.artifacts, slug) &&
            !files.has(file)
          ) {
            try {
              sourceFile(project, file);
            } catch (cause) {
              throw new Error(
                "Потерян макет " + item.group + "/" + key + " · " + file,
                { cause },
              );
            }
          }
        }
      }
    }
    for (const section of withPublication(catalog, manifest, true).sections) {
      const targets = [
        ...(section.links ?? []).map((link) => link.href),
        ...section.items.flatMap((item) => [
          ...Object.values(item.frames),
          ...Object.values(item.artifacts ?? {}),
          ...targetFiles(item.artifactTargets),
        ]),
      ];
      for (const target of targets) {
        if (
          !files.has(
            target.startsWith("opendesign-build/v1/")
              ? "opendesign-build/frame.html"
              : target,
          )
        ) {
          throw new Error(`В публикации отсутствует файл витрины: ${target}`);
        }
      }
    }
  }

  validateResources(project, files);
  if (listOnly) {
    const entries = [...files].sort().map((path) => ({
      path,
      bytes: statSync(sourceFile(project, path)).size,
    }));
    return JSON.stringify(
      {
        app: id,
        files: entries,
        bytes: entries.reduce((sum, file) => sum + file.bytes, 0),
      },
      null,
      2,
    );
  }
  const output =
    slug === undefined
      ? join(root, "dist", "design", id)
      : join(root, "dist", "design-artifacts", id, slug);
  const parent = dirname(output);
  for (const path of [
    join(root, "dist"),
    join(root, "dist", "design-artifacts"),
    join(root, "dist", "design"),
    parent,
    output,
    join(output, "rev"),
    join(output, "latest"),
    join(output, "__design_project.json"),
    join(output, "latest", "__design_project.json"),
  ]) {
    if (existsSync(path) && realpathSync(path) !== path) {
      throw new Error("Путь экспорта ведёт через ссылку: " + path);
    }
  }
  mkdirSync(parent, { recursive: true });
  if (realpathSync(parent) !== parent) {
    throw new Error(`Путь экспорта ведёт через ссылку: ${parent}`);
  }
  const staging = mkdtempSync(join(parent, ".design-export-"));
  const next = join(staging, "next");
  const previous = join(staging, "previous");
  try {
    for (const file of files) {
      const source = sourceFile(project, file);
      const destination = join(next, file);
      mkdirSync(dirname(destination), { recursive: true });
      if (file === "opendesign-build/catalog-data.js") {
        writeFileSync(
          destination,
          catalogData(
            projectCatalog(root, id),
            manifest,
            false,
            process.env.DESIGN_FEEDBACK_ENABLED === "true"
              ? "/design-feedback/v1"
              : undefined,
            true,
          ),
        );
      } else {
        copyFileSync(source, destination);
      }
    }
    if (slug === undefined) {
      writeFileSync(
        join(next, "__design_project.json"),
        JSON.stringify({ id }),
      );
      const lock = join(parent, ".design-revision-lock-" + id);
      mkdirSync(lock);
      try {
        const archive = publishRevision(staging, next, output);
        for (const dir of [output, join(output, "latest")]) {
          copyFileSync(
            join(archive, "__design_project.json"),
            join(dir, "__design_project.json"),
          );
        }
        return archive;
      } finally {
        rmSync(lock, { recursive: true });
      }
    } else {
      const url = entry.split("/").map(encodeURIComponent).join("/");
      writeFileSync(
        join(next, "index.html"),
        `<!doctype html>
<html lang="ru"><meta charset="utf-8"><title>Просмотр прототипа</title>
<noscript><meta http-equiv="refresh" content="0;url=${url}"></noscript>
<a href="${url}">Открыть прототип</a>
<script>
const entry = new URL(document.querySelector("a").href);
entry.search = location.search;
entry.hash = location.hash;
location.replace(entry.href);
</script></html>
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
    const listOnly = process.argv.includes("--list");
    const args = process.argv.slice(2).filter((arg) => arg !== "--list");
    if (args.length > 1) {
      throw new Error("Запуск: pnpm design:export [имя-артефакта]");
    }
    if (!args.length) {
      const pnpm = process.env.npm_execpath;
      if (!pnpm) {
        throw new Error("Запустите pnpm design:export из frontend/.");
      }
      execFileSync(process.execPath, [pnpm, "run", "build:opendesign"], {
        cwd: process.cwd(),
        stdio: "inherit",
      });
    }
    const result = exportDesign(process.cwd(), args[0], listOnly);
    console.log(listOnly ? result : `Каталог для публикации: ${result}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
