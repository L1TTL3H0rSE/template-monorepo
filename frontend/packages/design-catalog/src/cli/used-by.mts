import { globSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve, relative } from "node:path";

import { babelParse, parse } from "vue/compiler-sfc";

import type { CatalogState } from "../catalog/states.ts";
import { frameId, type CatalogItem, type FrameGroup } from "../model.ts";

function importsOf(file: string, source: string) {
  const { descriptor, errors } = parse(source, { filename: file });
  if (errors.length) {
    throw new Error(errors.join("\n"));
  }
  return [descriptor.script, descriptor.scriptSetup].flatMap((script) => {
    if (!script) {
      return [];
    }
    const ast = babelParse(script.content, {
      sourceType: "module",
      plugins: [
        "typescript",
        "decorators-legacy",
        ...(script.lang?.endsWith("x") ? ["jsx" as const] : []),
      ],
    });
    return ast.program.body.flatMap((node) =>
      node.type === "ImportDeclaration" && node.importKind !== "type"
        ? [
            {
              node,
              line: script.loc.start.line + (node.loc?.start.line ?? 1) - 1,
            },
          ]
        : [],
    );
  });
}

export function frameSources(root: string, app?: string) {
  const require = createRequire(import.meta.url);
  return globSync(
    [
      "packages/components/design/frames/**/*.frames.ts",
      "applications/" + (app ?? "*") + "/design/frames/**/*.frames.ts",
    ],
    { cwd: root },
  )
    .sort()
    .map((file) => {
      const metadata = join(root, file);
      const descriptor: FrameGroup = require(metadata).default;
      const from = (path: string) =>
        relative(root, resolve(dirname(metadata), path)).replaceAll("\\", "/");
      return {
        descriptor,
        paths: {
          implementation: descriptor.source && from(descriptor.source),
          fixture: descriptor.fixtureSource && from(descriptor.fixtureSource),
          frame: file
            .replaceAll("\\", "/")
            .replace(/\.frames\.ts$/u, ".frame.vue"),
        },
      };
    });
}

export function usageIndex(
  root: string,
  item: Pick<CatalogItem, "group" | "primitive">,
  states: CatalogState[],
  selected?: string,
) {
  const files = globSync(
    [
      "applications/" + (selected ?? "*") + "/{app,screens}/**/*.vue",
      "packages/*/src/**/*.vue",
    ],
    { cwd: root },
  ).sort();
  const components = join(root, "packages/components");
  const packageName: string = JSON.parse(
    readFileSync(join(components, "package.json"), "utf8"),
  ).name;
  const descriptors = new Map<string, FrameGroup>();
  const targets = new Set<string>();
  for (const { descriptor, paths } of frameSources(root, selected)) {
    if (!paths.implementation) {
      continue;
    }
    descriptors.set(paths.implementation, descriptor);
    if (!descriptor.extend && descriptor.group === item.group) {
      targets.add(resolve(root, paths.implementation));
    }
  }
  const matches = [];
  const unreadable: string[] = [];
  const pairs = new Map<string, Set<string>>();
  function addPairs(group: string | undefined, names?: Record<string, string>) {
    for (const state of states) {
      const id = frameId(state.file);
      if (!id || !state.artifact || state.item.group !== group) {
        continue;
      }
      if (names && !Object.hasOwn(names, id.split("/").at(-1)!)) {
        continue;
      }
      const ids = pairs.get(state.artifact) ?? new Set<string>();
      ids.add(id);
      pairs.set(state.artifact, ids);
    }
  }
  addPairs(item.group);
  for (const file of files) {
    const path = join(root, file);
    const projectPath = file.replaceAll("\\", "/");
    let imports;
    try {
      imports = importsOf(file, readFileSync(path, "utf8"));
    } catch {
      // Незаконченный черновик не должен блокировать карточки остальных компонентов.
      unreadable.push(projectPath);
      continue;
    }
    for (const { node, line } of imports) {
      const from = node.source.value;
      const app = /^(applications\/[^/]+)\//u.exec(projectPath)?.[1];
      const importedFile =
        app && /^(?:~|@)\//u.test(from)
          ? resolve(root, app, "app", from.slice(2))
          : app && from.startsWith("#screens/")
            ? resolve(root, app, from.slice(1))
            : from.startsWith(".")
              ? resolve(dirname(path), from)
              : undefined;
      for (const binding of node.specifiers) {
        const named =
          binding.type === "ImportSpecifier" &&
          binding.importKind !== "type" &&
          from === packageName &&
          binding.imported.type === "Identifier" &&
          binding.imported.name === item.primitive;
        const direct =
          binding.type === "ImportDefaultSpecifier" &&
          importedFile &&
          targets.has(importedFile);
        if (!named && !direct) {
          continue;
        }
        matches.push({
          basis: "vue-import",
          file: projectPath,
          binding: binding.local.name,
          line,
        });
        const owner = descriptors.get(projectPath);
        if (owner) {
          addPairs(owner.group, owner.states);
        }
      }
    }
  }
  return {
    evidence:
      "Импорт связывает исходные файлы. HTML-пара связывает состояние с макетом. Видимость компонента при конкретных данных проверяется в самом фрейме.",
    imports: matches,
    byApp: matches.reduce<Record<string, typeof matches>>((groups, match) => {
      const key = match.file.startsWith("applications/")
        ? match.file.split("/")[1]!
        : "shared";
      (groups[key] ??= []).push(match);
      return groups;
    }, Object.create(null)),
    unreadable,
    artifacts: [...pairs].map(([file, ids]) => ({
      basis: "html-pair",
      file,
      states: [...ids],
    })),
  };
}
