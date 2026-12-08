import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, parseEnv } from "node:util";

import { workspace } from "./workspace.mts";
import { readDecision } from "../decision.mts";
import { catalogData, catalogUses, type DesignPublication } from "../model.ts";
import { projectCatalog } from "../project-catalog.mts";
import { validateResources } from "../resources.mts";
import { catalogFrameHash, designCatalogFileUrl } from "../urls.ts";

export function publishDesign(frontend: string, args: string[]) {
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      title: { type: "string" },
      file: { type: "string", multiple: true },
    },
  });
  const [slug, selected = "index.html"] = positionals;
  if (
    !slug ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ||
    positionals.length > 2
  ) {
    throw new Error(
      'Запуск: pnpm design:publish имя [вариант.html] [--title "Название"] [--file файл]',
    );
  }
  const project = workspace(realpathSync(frontend)).project;
  const directory = join(project, "prototypes", slug);
  const entry = selected.replaceAll("\\", "/");
  if (!entry.endsWith(".html")) {
    throw new Error("Выберите HTML-файл прототипа.");
  }
  const manifestFile = join(project, "publish.json");
  const data = join(project, "opendesign-build", "catalog-data.js");
  const staging = join(project, ".design-publish");
  try {
    mkdirSync(staging);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new Error(
        `Публикация уже запущена. Если прошлый запуск прервался, удалите ${staging}.`,
        { cause: error },
      );
    }
    throw error;
  }
  const nextManifest = join(staging, "publish.json");
  const nextData = join(staging, "catalog-data.js");
  try {
    const publication: DesignPublication = JSON.parse(
      readFileSync(manifestFile, "utf8"),
    );
    const previous = Object.hasOwn(publication.artifacts, slug)
      ? publication.artifacts[slug]
      : undefined;
    const catalog = projectCatalog(frontend);
    const version = readDecision(directory, entry);
    const files = new Set(previous?.files);
    // После привязки к Vue прежний HTML и его ресурсы нужны сравнению даже при выборе другого варианта.
    if (
      previous &&
      previous.entry !== entry &&
      catalogUses(catalog, `prototypes/${slug}/${previous.entry}`)
    ) {
      files.add(previous.entry);
      for (const file of previous.variantFiles ?? []) {
        files.add(file);
      }
    }
    const variantFiles = values.file
      ? [...new Set(values.file.map((file) => file.replaceAll("\\", "/")))]
      : previous?.entry === entry
        ? previous.variantFiles
        : undefined;
    for (const file of [entry, ...files, ...(variantFiles ?? [])]) {
      const source = join(directory, file);
      if (
        file
          .split("/")
          .some(
            (part) => !part || part.startsWith(".") || /[:%?#]/u.test(part),
          ) ||
        realpathSync(source) !== source ||
        !statSync(source).isFile()
      ) {
        throw new Error(`Нужен файл внутри prototypes/${slug}: ${file}`);
      }
    }
    const title = values.title?.trim() || previous?.title || slug;
    validateResources(
      project,
      new Set([
        "design-system/tokens.css",
        ...[entry, ...files, ...(variantFiles ?? [])].map(
          (file) => `prototypes/${slug}/${file}`,
        ),
      ]),
    );
    publication.artifacts[slug] = {
      ...previous,
      entry,
      files: [...files],
      title,
      version,
      variantFiles,
    };
    const next = JSON.stringify(publication, null, 2) + "\n";
    writeFileSync(
      nextData,
      catalogData(catalog, publication, true, undefined, true),
    );
    writeFileSync(nextManifest, next);
    const backup = join(staging, "previous.json");
    copyFileSync(manifestFile, backup);
    renameSync(nextManifest, manifestFile);
    try {
      renameSync(nextData, data);
    } catch (error) {
      renameSync(backup, manifestFile);
      throw error;
    }

    return `prototypes/${slug}/${entry}`;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const frontend = process.cwd();
    const project = workspace(frontend).project;
    if (!existsSync(join(project, "opendesign-build/index.html"))) {
      const pnpm = process.env.npm_execpath;
      if (!pnpm) {
        throw new Error(
          "Для первой сборки выполните pnpm design:publish из frontend/.",
        );
      }
      execFileSync(process.execPath, [pnpm, "run", "build:opendesign"], {
        cwd: frontend,
        stdio: "inherit",
      });
    }
    const file = publishDesign(frontend, process.argv.slice(2));
    const env = workspace(frontend).env;
    const setting = existsSync(env)
      ? parseEnv(readFileSync(env, "utf8")).NUXT_PUBLIC_OPENDESIGN_PROJECT_URL
      : undefined;
    const url = designCatalogFileUrl(setting, file);
    console.log(
      url
        ? "Прототип в витрине: " + url
        : "Откройте pnpm design:dev и добавьте к адресу " +
            catalogFrameHash(file),
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
