import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, parseEnv } from "node:util";

import { workspace } from "./workspace.mts";
import {
  decisionFile,
  readDecisionMetadata,
  selectConcept,
} from "../decision.mts";
import {
  captureDesignBase,
  changesDiff,
  DesignWriteConflict,
  withDesignWrite,
} from "../designWrite.mts";
import { catalogData, catalogUses, type DesignPublication } from "../model.ts";
import { projectCatalog } from "../project-catalog.mts";
import { fixturePath } from "../public-fixtures.mts";
import {
  localResources,
  sourceFile,
  validateResources,
} from "../resources.mts";
import { sha256 } from "../snapshot.mts";
import { catalogFrameHash, designCatalogFileUrl } from "../urls.ts";

function collectResources(
  project: string,
  slug: string,
  entry: string,
  manifest: DesignPublication,
) {
  const prefix = "prototypes/" + slug + "/";
  const pending = new Set([prefix + entry]);
  const fixtures = new Set<string>();
  const shared = new Map(
    Object.values(manifest.artifacts).flatMap((item) =>
      (item.fixtures ?? []).map((id) => [fixturePath(id), id] as const),
    ),
  );
  for (const file of pending) {
    for (const resource of localResources(project, file).keys()) {
      if (resource === "design-system/tokens.css") {
        continue;
      }
      if (shared.has(resource)) {
        fixtures.add(shared.get(resource)!);
        continue;
      }
      if (resource === prefix + entry) {
        continue;
      }
      if (
        !resource.startsWith(prefix) ||
        !/\.(?:js|css|svg|jpe?g|png|gif|webp|avif|woff2?)$/iu.test(resource)
      ) {
        throw new Error(
          "Проверьте ресурс перед публикацией и укажите его явно через --file: " +
            resource,
        );
      }
      pending.add(resource);
    }
  }
  return {
    files: [...pending].slice(1).map((name) => name.slice(prefix.length)),
    fixtures: [...fixtures],
  };
}

export function publishDesign(frontend: string, args: string[], app?: string) {
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      title: { type: "string" },
      reason: { type: "string" },
      resources: { type: "boolean" },
      file: { type: "string", multiple: true },
      "dry-run": { type: "boolean" },
      expected: { type: "string" },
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
  const { root, project, id } = workspace(frontend, app);
  const directory = join(project, "prototypes", slug);
  const entry = selected.replaceAll("\\", "/");
  if (!entry.endsWith(".html") || /\p{Cc}/u.test(entry)) {
    throw new Error("Выберите HTML-файл прототипа.");
  }
  const manifestFile = join(project, "publish.json");
  const data = join(project, "opendesign-build", "catalog-data.js");
  const dependencies = [join(project, "design-system/tokens.css")];
  const expectedFor = captureDesignBase(root, id, dependencies);
  const before = readFileSync(manifestFile, "utf8");
  const publication: DesignPublication = JSON.parse(before);
  const previous = Object.hasOwn(publication.artifacts, slug)
    ? publication.artifacts[slug]
    : undefined;
  const catalog = projectCatalog(root, id);
  sourceFile(directory, entry);
  const decision = decisionFile(directory);
  const oldDecision = readFileSync(decision, "utf8");
  const newDecision =
    values.reason !== undefined
      ? selectConcept(oldDecision, entry, values.reason)
      : oldDecision;
  const { version } = readDecisionMetadata(directory, entry, newDecision);
  const collected = values.resources
    ? collectResources(project, slug, entry, publication)
    : undefined;
  const fixtures = collected?.fixtures.length
    ? [...new Set([...(previous?.fixtures ?? []), ...collected.fixtures])]
    : previous?.fixtures;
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
  const variantFiles =
    values.file || collected
      ? [
          ...new Set([
            ...(
              values.file ??
              (previous?.entry === entry ? (previous.variantFiles ?? []) : [])
            ).map((file) => file.replaceAll("\\", "/")),
            ...(collected?.files ?? []),
          ]),
        ]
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
      ...(fixtures ?? []).map(fixturePath),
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
    fixtures,
    variantFiles,
  };
  const next = JSON.stringify(publication, null, 2) + "\n";
  const contents = catalogData(catalog, publication, true, undefined, true);
  const file = `prototypes/${slug}/${entry}`;
  const payload = {
    operation: "publish",
    file,
    manifest: sha256(next),
    decision: sha256(newDecision),
    data: sha256(contents),
  };
  const expected = expectedFor(payload);
  if (values["dry-run"]) {
    const path = relative(root, manifestFile).replaceAll("\\", "/");
    const choicePath = relative(root, decision).replaceAll("\\", "/");
    return JSON.stringify(
      {
        expected,
        files: [...(oldDecision === newDecision ? [] : [choicePath]), path],
        resources: [entry, ...files, ...(variantFiles ?? [])],
        fixtures,
        generated: [relative(root, data).replaceAll("\\", "/")],
        diff: [
          oldDecision === newDecision
            ? ""
            : changesDiff(choicePath, oldDecision, newDecision),
          before === next ? "" : changesDiff(path, before, next),
        ]
          .filter(Boolean)
          .join("\n\n"),
      },
      null,
      2,
    );
  }
  return withDesignWrite(
    root,
    id,
    payload,
    values.expected ?? expected,
    (staging) => {
      const nextManifest = join(staging, "publish.json");
      const nextChoice = join(staging, "new.md");
      const priorChoice = join(staging, "previous.md");
      if (newDecision !== oldDecision) {
        writeFileSync(nextChoice, newDecision);
        writeFileSync(priorChoice, oldDecision);
      }
      const nextData = join(staging, "catalog-data.js");
      writeFileSync(nextData, contents);
      writeFileSync(nextManifest, next);
      const backup = join(staging, "previous.json");
      writeFileSync(backup, before);
      if (
        readFileSync(manifestFile, "utf8") !== before ||
        readFileSync(decision, "utf8") !== oldDecision
      ) {
        throw new DesignWriteConflict();
      }
      mkdirSync(join(project, "opendesign-build"), { recursive: true });
      if (newDecision !== oldDecision) {
        renameSync(nextChoice, decision);
      }
      try {
        renameSync(nextManifest, manifestFile);
        renameSync(nextData, data);
      } catch (error) {
        if (
          newDecision !== oldDecision &&
          readFileSync(decision, "utf8") === newDecision
        ) {
          renameSync(priorChoice, decision);
        }
        if (readFileSync(manifestFile, "utf8") === next) {
          renameSync(backup, manifestFile);
        }
        throw error;
      }
      return file;
    },
    dependencies,
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const frontend = process.cwd();
    const project = workspace(frontend).project;
    if (process.argv.includes("--dry-run")) {
      console.log(publishDesign(frontend, process.argv.slice(2)));
    } else {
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
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
