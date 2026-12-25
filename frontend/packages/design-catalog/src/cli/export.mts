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
import {
  acceptedRevisions,
  acceptedStates,
  readAccepted,
  restoreRevision,
} from "../accepted.mts";
import { displayHtml } from "../appearance-html.mts";
import { boardDocument } from "../appearance.ts";
import { acceptedResource } from "../catalog/acceptedStates.ts";
import { catalogView } from "../catalogModel.ts";
import { readDecision } from "../decision.mts";
import {
  artifactPreviewFile,
  frameId,
  serializeCatalog,
  type DesignPublication,
} from "../model.ts";
import { projectCatalog } from "../project-catalog.mts";
import { verifyFixture } from "../public-fixtures.mts";
import { targetFiles } from "../references.ts";
import { sourceFile, validateResources } from "../resources.mts";
import { lockPublication, publishRevision } from "../revisions.mts";
import { snapshotBundle, workspaceProvenance } from "../snapshot.mts";

export function exportDesign(
  frontend: string,
  slug?: string,
  listOnly = false,
) {
  const root = realpathSync(frontend);
  const selected = workspace(root);
  const { project, directory, id } = selected;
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
  const catalog = slug === undefined ? projectCatalog(root, id) : undefined;
  const published = catalog && catalogView(catalog, manifest, "published");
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
    for (const fixture of artifact.fixtures ?? []) {
      files.add(verifyFixture(directory, project, fixture));
    }
    for (const file of [...artifact.files, ...(artifact.variantFiles ?? [])]) {
      files.add(`prototypes/${name}/${file}`);
    }
  }
  if (catalog && published) {
    files.add("index.html");
    for (const file of manifest.catalog) {
      files.add(file);
    }
    for (const file of globSync("opendesign-build/**/*", { cwd: project })) {
      if (statSync(join(project, file)).isFile()) {
        files.add(file.replaceAll("\\", "/"));
      }
    }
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
    for (const section of published.sections) {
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
  const displays = new Map<string, string>();
  if (published?.viewports?.profiles?.length) {
    // У артефакта могут быть десятки вложенных HTML-ресурсов. Своя версия
    // с профилем нужна только точкам входа карточек из публикуемого каталога.
    const entries = new Set<string>();
    for (const section of published.sections) {
      for (const item of section.items) {
        for (const [key, file] of Object.entries(item.frames)) {
          if (!frameId(file)) {
            entries.add(file);
          } else if (item.artifactTargets?.[key]) {
            for (const target of item.artifactTargets[key]) {
              entries.add(target.entry);
            }
          } else {
            const preview = artifactPreviewFile(item, key);
            if (preview) {
              entries.add(preview);
            }
          }
        }
      }
    }
    for (const file of entries) {
      if (!file.endsWith(".html")) {
        continue;
      }
      if (!files.has(file)) {
        throw new Error("Не найден исходник кадра доски: " + file);
      }
      const path = boardDocument(file);
      if (files.has(path)) {
        throw new Error(
          "Путь представления доски занят файлом проекта: " + path,
        );
      }
      displays.set(path, file);
    }
  }
  if (listOnly) {
    const entries = [...files, ...displays.keys()].sort().map((path) => ({
      path,
      bytes: displays.has(path)
        ? Buffer.byteLength(
            displayHtml(readFileSync(sourceFile(project, displays.get(path)!))),
          )
        : statSync(sourceFile(project, path)).size,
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
    join(output, acceptedResource),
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
    const provenance = catalog && workspaceProvenance(root, id);
    for (const file of files) {
      const source = sourceFile(project, file);
      const destination = join(next, file);
      mkdirSync(dirname(destination), { recursive: true });
      if (file === "opendesign-build/catalog-data.js" && published) {
        writeFileSync(
          destination,
          serializeCatalog(
            published,
            false,
            process.env.DESIGN_FEEDBACK_ENABLED === "true"
              ? "/design-feedback/v1"
              : undefined,
          ),
        );
      } else {
        copyFileSync(source, destination);
      }
    }
    // Условия изолированного кадра не должны менять байты HTML-эталона.
    for (const [output, input] of displays) {
      writeFileSync(
        join(next, output),
        displayHtml(readFileSync(join(next, input))),
        { flag: "wx" },
      );
    }
    if (catalog && published && provenance) {
      writeFileSync(
        join(next, "__design_project.json"),
        JSON.stringify({ id }),
      );
      const lock = join(parent, ".design-revision-lock-" + id);
      const release = lockPublication(staging, lock);
      try {
        if (workspaceProvenance(root, id).source !== provenance.source) {
          throw new Error(
            "Исходники изменились во время экспорта. Повторите публикацию.",
          );
        }
        snapshotBundle(root, id, next, catalog, published, provenance);
        const accepted = readAccepted(directory);
        return publishRevision(staging, next, output, {
          index: JSON.stringify(acceptedStates(accepted)),
          restore(archive) {
            for (const revision of acceptedRevisions(accepted)) {
              if (!restoreRevision(selected, revision, archive)) {
                throw new Error("Нет архива принятой ревизии " + revision);
              }
            }
          },
        });
      } finally {
        release();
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
