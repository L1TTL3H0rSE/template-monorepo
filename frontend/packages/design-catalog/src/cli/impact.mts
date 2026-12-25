import { execFileSync } from "node:child_process";
import { existsSync, globSync, readFileSync } from "node:fs";
import { basename, dirname, extname, relative, resolve } from "node:path";

import { parse as parseHtml, type DefaultTreeAdapterTypes } from "parse5";
import valueParser from "postcss-value-parser";
import { parse as parseVue } from "vue/compiler-sfc";

import { frameSources, importsOf } from "./used-by.mts";
import type { CatalogState } from "../catalog/states.ts";
import { componentId, frameId } from "../model.ts";
import { targetFiles } from "../references.ts";
import { componentsPath } from "../workspace-config.mts";

const portable = (path: string) => path.replaceAll("\\", "/");

function styleReferences(css: string) {
  const references = [
    ...css.matchAll(/@(?:import|use|forward)\s+["']([^"']+)["']/gu),
  ].map((match) => match[1]!);
  valueParser(css).walk((node) => {
    if (node.type === "function" && node.value.toLowerCase() === "url") {
      const value = node.nodes.find((child) => child.type !== "space");
      if (value?.type === "string" || value?.type === "word") {
        references.push(value.value);
      }
      return false;
    }
  });
  return references;
}

function htmlReferences(html: string) {
  type Node = DefaultTreeAdapterTypes.ChildNode;
  const nodes: Node[] = [...parseHtml(html).childNodes];
  const references: string[] = [];
  for (const node of nodes) {
    if ("childNodes" in node) {
      nodes.push(...node.childNodes);
    }
    if ("content" in node) {
      nodes.push(...node.content.childNodes);
    }
    if ("attrs" in node) {
      for (const { name, value } of node.attrs) {
        if (
          name === "src" ||
          name === "poster" ||
          (name === "href" && node.tagName === "link")
        ) {
          references.push(value);
        } else if (name === "style") {
          references.push(...styleReferences(value));
        }
      }
      if (node.tagName === "style") {
        for (const child of node.childNodes) {
          if (child.nodeName === "#text" && "value" in child) {
            references.push(...styleReferences(child.value));
          }
        }
      }
    }
  }
  return references;
}

function revision(root: string, directory: string) {
  try {
    return (
      execFileSync(
        "git",
        ["-C", resolve(root, directory), "log", "-1", "--format=%H", "--", "."],
        {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        },
      ).trim() || undefined
    );
  } catch {
    return undefined;
  }
}

function cause(file: string, tokenSource: string) {
  if (
    file === tokenSource ||
    /(?:^|\/)_(?:breakpoints|runtime-tokens)\.(?:scss|ts)$/u.test(file)
  ) {
    return "tokens";
  }
  if (/\.(?:woff2?|otf|ttf)$/iu.test(file)) {
    return "font";
  }
  if (/\.(?:css|scss|sass)$/iu.test(file)) {
    return "stylesheet";
  }
  if (/\.vue$/iu.test(file)) {
    return "vue";
  }
  return "source";
}

export function changedFrames(
  root: string,
  app: string,
  states: CatalogState[],
  changes: string[],
) {
  const changed = changes
    .map((x) => x.replaceAll("\\", "/").replace(/^frontend\//u, ""))
    .filter(
      (x) =>
        !x.startsWith("applications/") ||
        x.startsWith("applications/" + app + "/"),
    );
  if (changes.length && !changed.length) {
    return [];
  }
  const project = "applications/" + app;
  const components = componentsPath(root);
  const styles = components + "/src/assets/scss";
  const tokenSource = components + "/src/design-tokens.json";
  const globalStyles = styles + "/global.scss";
  const sassApi = styles + "/api.scss";
  const modules = globSync(
    [
      "packages/*/{src,design}/**/*.{vue,css,scss}",
      project + "/{app,screens,design}/**/*.{vue,css,scss}",
      "opendesign/design-system/**/*.{html,css,scss}",
      project + "/opendesign/{design-system,prototypes}/**/*.{html,css,scss}",
    ],
    { cwd: root },
  )
    .map(portable)
    // Ленивые импорты редактора не относятся к графу экранов. Любое изменение
    // самого инструмента останется вне графа и потребует полного прогона.
    .filter((file) => !file.startsWith("packages/design-catalog/"));
  const known = new Set([...modules, ...changed]);
  const packageName = JSON.parse(
    readFileSync(resolve(root, components, "package.json"), "utf8"),
  ).name;
  const library = new Map(
    modules
      .filter((p) => p.startsWith(components + "/src/") && p.endsWith(".vue"))
      .map((p) => [p.split("/").at(-1)!.slice(0, -4), p]),
  );
  const reverse = new Map<string, Set<string>>();
  const gaps: string[] = [];
  function edge(from: string | undefined, to: string) {
    if (!from || from === to) {
      return;
    }
    const destinations = reverse.get(from) ?? new Set<string>();
    destinations.add(to);
    reverse.set(from, destinations);
  }
  function local(file: string, name: string) {
    const path = name.split(/[?#]/u, 1)[0]!;
    if (!path || path.startsWith("/") || /^[\w+.-]+:/u.test(path)) {
      return;
    }
    const target = portable(relative(root, resolve(root, dirname(file), path)));
    if (target.startsWith("../")) {
      return;
    }
    if (known.has(target)) {
      return target;
    }
    return [
      target + ".vue",
      target + ".scss",
      target + ".css",
      portable(
        dirname(target) +
          "/_" +
          basename(target) +
          (extname(target) ? "" : ".scss"),
      ),
    ].find((candidate) => known.has(candidate));
  }
  for (const asset of [globalStyles, sassApi, styles + "/_breakpoints.scss"]) {
    edge(tokenSource, asset);
  }
  // tokens.css собирает генератор, поэтому его источники по импортам не видны.
  const reference = components + "/scripts/design-system";
  const drafts = [...library].flatMap(([name, file]) => {
    const page = componentId(name);
    return known.has(`opendesign/design-system/frames/${page}.html`) &&
      !existsSync(resolve(root, reference, `primitives/${page}.scss`))
      ? [file]
      : [];
  });
  for (const asset of [
    "opendesign/design-system/tokens.css",
    project + "/opendesign/design-system/tokens.css",
  ]) {
    for (const input of [
      tokenSource,
      globalStyles,
      sassApi,
      reference + "/tokens.scss",
      ...globSync(reference + "/primitives/*.scss", { cwd: root }).map(
        portable,
      ),
      ...drafts,
    ]) {
      edge(input, asset);
    }
  }
  for (const file of modules) {
    const path = resolve(root, file);
    try {
      const code = readFileSync(path, "utf8");
      if (!file.endsWith(".vue")) {
        const refs = file.endsWith(".html")
          ? htmlReferences(code)
          : styleReferences(code);
        for (const name of refs) {
          edge(local(file, name), file);
        }
        continue;
      }
      edge(globalStyles, file);
      const { descriptor } = parseVue(code, { filename: file });
      for (const style of descriptor.styles) {
        if (style.lang === "scss") {
          edge(sassApi, file);
        }
        for (const name of [
          ...styleReferences(style.content),
          ...(style.src ? [style.src] : []),
        ]) {
          edge(local(file, name), file);
        }
      }
      if (/\bimport\s*\(/u.test(code)) {
        gaps.push(file);
      }
      for (const { node } of importsOf(file, code)) {
        const name = node.source.value;
        const source = name.startsWith("#screens/")
          ? local(project + "/root.ts", name.slice(1))
          : /^[~@]\//u.test(name)
            ? local(
                file.startsWith(components + "/")
                  ? components + "/src/root.ts"
                  : project + "/app/root.ts",
                name.slice(2),
              )
            : name === packageName + "/styles"
              ? globalStyles
              : name.startsWith(".")
                ? local(file, name)
                : undefined;
        const sources =
          name === packageName
            ? node.specifiers.flatMap((spec) =>
                spec.type === "ImportSpecifier" &&
                spec.importKind !== "type" &&
                spec.imported.type === "Identifier"
                  ? [library.get(spec.imported.name)]
                  : [],
              )
            : [source];
        for (const source of sources) {
          edge(source, file);
        }
      }
    } catch {
      gaps.push(file);
    }
  }
  const reasons = new Map<string, Map<string, string[]>>();
  const queue = changed.map((file) => [file]);
  for (const chain of queue) {
    const origin = chain[0]!;
    const current = chain.at(-1)!;
    const paths = reasons.get(current) ?? new Map<string, string[]>();
    if (paths.has(origin)) {
      continue;
    }
    paths.set(origin, chain);
    reasons.set(current, paths);
    for (const next of reverse.get(current) ?? []) {
      queue.push([...chain, next]);
    }
  }
  const sources = frameSources(root, app);
  const revisions = {
    app: revision(root, project),
    library: revision(root, components),
  };
  const mapped = new Set<string>();
  const result = states.flatMap((state) => {
    const id = frameId(state.file) ?? state.file;
    const descriptor = sources.find(
      (s) =>
        s.descriptor.group === state.item.group &&
        Object.hasOwn(s.descriptor.states, id.split("/").at(-1)!),
    );
    const observed = [
      descriptor?.paths.implementation,
      descriptor?.paths.fixture,
      descriptor?.descriptor.descriptorFile &&
        portable(relative(root, descriptor.descriptor.descriptorFile)),
      descriptor?.stateRenderers[id.split("/").at(-1)!],
    ];
    const key = state.values.join("/");
    const assets = [
      state.artifact,
      state.file,
      ...targetFiles(
        state.item.artifactTargets?.[key]
          ? { [key]: state.item.artifactTargets[key] }
          : {},
      ),
      ...(state.item.figma?.[key] ?? []).map((ref) => ref.snapshot),
    ];
    const artifactPaths = assets.flatMap((file) =>
      file && !frameId(file)
        ? [
            project + "/opendesign/" + file,
            ...(file.startsWith("design-system/")
              ? ["opendesign/" + file]
              : []),
          ]
        : [],
    );
    const pathsFor = (files: (string | undefined)[]) =>
      [...new Set(files)].flatMap((file) =>
        file ? [...(reasons.get(file)?.values() ?? [])] : [],
      );
    const paths = pathsFor(observed);
    const referencePaths = pathsFor(artifactPaths);
    const linked = [...new Set(referencePaths.map((chain) => chain[0]!))];
    for (const path of [...paths, ...referencePaths]) {
      mapped.add(path[0]!);
    }
    return [
      {
        id,
        app,
        paths,
        linked,
        causes: [
          ...paths.map((path) => ({
            kind: cause(path[0]!, tokenSource),
            side: "vue",
            path,
          })),
          ...referencePaths.map((path) => ({
            kind: cause(path[0]!, tokenSource),
            side: "html",
            path,
          })),
        ],
        revisions,
        scenarios: state.item.scenarios?.[key]?.map((s) => s.id) ?? [],
        title: state.context + " · " + state.title,
        artifact: state.artifact,
        figma: state.item.figma?.[key]?.map((ref) => ({
          node: ref.node,
          revision: ref.revision,
          approval: ref.approval?.source,
        })),
      },
    ];
  });
  const unmapped = changed.filter((c) => !mapped.has(c));
  const full = !changes.length || gaps.length > 0 || unmapped.length > 0;
  return result
    .filter((entry) => full || entry.paths.length || entry.linked.length)
    .map((entry) => ({
      ...entry,
      ...(gaps.length || unmapped.length
        ? { expanded: { gaps, unmapped } }
        : {}),
    }));
}
