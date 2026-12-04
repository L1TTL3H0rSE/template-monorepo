import { existsSync, globSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";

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

export function usageIndex(
  root: string,
  item: Pick<CatalogItem, "group" | "primitive">,
  states: CatalogState[],
) {
  const require = createRequire(import.meta.url);
  const files = globSync(
    ["applications/*/app/**/*.vue", "packages/*/src/**/*.vue"],
    { cwd: root },
  ).sort();
  const components = join(root, "packages/components");
  const packageName: string = JSON.parse(
    readFileSync(join(components, "package.json"), "utf8"),
  ).name;
  const descriptors = new Map<string, FrameGroup>();
  const targets = new Set<string>();
  for (const file of files) {
    const absolute = join(root, file);
    const metadata = absolute.replace(/\.vue$/u, ".frames.ts");
    if (!existsSync(metadata)) {
      continue;
    }
    const descriptor: FrameGroup = require(metadata).default;
    descriptors.set(file, descriptor);
    if (descriptor.group === item.group && !descriptor.extend) {
      targets.add(absolute);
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
      const app = /^(applications\/[^/]+\/app)\//u.exec(projectPath)?.[1];
      const importedFile =
        app && /^(?:~|@)\//u.test(from)
          ? resolve(root, app, from.slice(2))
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
        const owner = descriptors.get(file);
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
    unreadable,
    artifacts: [...pairs].map(([file, ids]) => ({
      basis: "html-pair",
      file,
      states: [...ids],
    })),
  };
}
