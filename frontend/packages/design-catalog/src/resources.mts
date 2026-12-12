import { readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";

import { parse, type DefaultTreeAdapterTypes } from "parse5";
import postcss from "postcss";
import parseValue from "postcss-value-parser";

export function sourceFile(root: string, file: string) {
  const path = join(root, file);
  if (
    file
      .split("/")
      .some(
        (part) => !part || part.startsWith(".") || /[:\\%?#]/u.test(part),
      ) ||
    realpathSync(path) !== path ||
    !statSync(path).isFile()
  ) {
    throw new Error(`Нужен обычный файл внутри opendesign: ${file}`);
  }
  return path;
}

const bundle = new URL("https://showcase.invalid/bundle/");

function packageResource(raw: string, base: URL) {
  const url = raw.trim();
  if (!url || url.startsWith("#") || /^(?:[a-z][\w+.-]*:|\/\/)/iu.test(url)) {
    return;
  }
  const resolved = new URL(url, base);
  if (resolved.origin !== bundle.origin) {
    return;
  }
  return {
    url,
    file: resolved.href.startsWith(bundle.href)
      ? decodeURIComponent(resolved.pathname.slice(bundle.pathname.length))
      : undefined,
  };
}

function cssResources(
  css: string,
  collect: (url: string, stylesheet?: boolean) => void,
) {
  const rules = postcss.parse(css);
  function urls(value: string, stylesheet = false) {
    parseValue(value).walk((node) => {
      if (node.type !== "function" || node.value.toLowerCase() !== "url") {
        return;
      }
      const child = node.nodes[0];
      if (child) {
        collect(
          child.type === "string"
            ? child.value
            : parseValue.stringify(node.nodes).trim(),
          stylesheet,
        );
      }
      return false;
    });
  }
  rules.walkDecls((declaration) => urls(declaration.value));
  rules.walkAtRules(/^import$/iu, (rule) => {
    const first = parseValue(rule.params).nodes.find(
      (node) => node.type !== "space" && node.type !== "comment",
    );
    if (first?.type === "string") {
      collect(first.value, true);
    } else {
      urls(rule.params, true);
    }
  });
}

// Проверяем ресурсы относительно того же <base>, что и браузер в опубликованной странице.
function htmlResources(
  html: string,
  initialBase: URL,
  check: (url: string, base: URL, kind?: "stylesheet" | "document") => void,
  inspectStyle?: (css: string) => void,
) {
  const elements: DefaultTreeAdapterTypes.Element[] = [];
  function visit(node: DefaultTreeAdapterTypes.Node) {
    if ("tagName" in node) {
      elements.push(node);
    }
    if ("childNodes" in node) {
      node.childNodes.forEach(visit);
    }
    if ("content" in node) {
      visit(node.content);
    }
  }
  visit(parse(html));
  const attr = (node: DefaultTreeAdapterTypes.Element, name: string) =>
    node.attrs.find((a) => a.name === name)?.value;
  const baseTag = elements.find(
    (node) => node.tagName === "base" && attr(node, "href"),
  );
  const base = baseTag
    ? new URL(attr(baseTag, "href")!, initialBase)
    : initialBase;
  const collect = (url: string, stylesheet?: boolean) =>
    check(url, base, stylesheet ? "stylesheet" : undefined);
  for (const element of elements) {
    const tag = element.tagName;
    for (const key of [
      "src",
      "poster",
      ...(tag === "link" || tag === "image" || tag === "use" ? ["href"] : []),
    ]) {
      const url = attr(element, key);
      if (url) {
        if (tag === "iframe" && key === "src") {
          check(url, base, "document");
          continue;
        }
        collect(
          url,
          tag === "link" &&
            key === "href" &&
            attr(element, "rel")
              ?.toLowerCase()
              .split(/\s+/u)
              .includes("stylesheet"),
        );
      }
    }
    for (const key of ["srcset", "imagesrcset"]) {
      const candidates = attr(element, key);
      if (!candidates) {
        continue;
      }
      // URL кандидата заканчивается пробелом или разделительной запятой; data: может содержать запятые.
      for (const match of candidates.matchAll(
        /(?:^|,)\s*(data:[^\s]+|[^,\s]+)(?:\s+[^,]*)?/giu,
      )) {
        collect(match[1]!);
      }
    }
    const style = attr(element, "style");
    if (style) {
      // В .dc.html движок подставляет значения из данных уже в браузере.
      const inline =
        "a{" +
        style.replace(/\{\{\s*[\w.]+\s*\}\}/gu, "var(--placeholder)") +
        "}";
      cssResources(inline, collect);
      inspectStyle?.(inline);
    }
    if (tag === "style") {
      const css = element.childNodes
        .map((n) => ("value" in n ? n.value : ""))
        .join("");
      cssResources(css, collect);
      inspectStyle?.(css);
    }
  }
}

export function authoredStylesheets(
  project: string,
  pages: Iterable<string>,
  excluded: (file: string) => boolean,
  inspectStyle?: (file: string, css: string) => void,
) {
  const documents = new Set<string>();
  const stylesheets = new Set<string>();
  const visit = (file: string, html: boolean) => {
    const visited = html ? documents : stylesheets;
    if (visited.has(file) || excluded(file)) {
      return;
    }
    visited.add(file);
    const source = readFileSync(sourceFile(project, file), "utf8");
    const page = new URL(file, bundle);
    const collect = (
      raw: string,
      base: URL,
      kind?: "stylesheet" | "document",
    ) => {
      if (!kind) {
        return;
      }
      const resource = packageResource(raw, base);
      if (!resource) {
        return;
      }
      const next = resource.file;
      if (!next) {
        throw new Error(
          `${file}: ресурс «${resource.url}» находится вне opendesign`,
        );
      }
      if (kind === "stylesheet" || /\.html?$/iu.test(next)) {
        visit(next, kind === "document");
      }
    };
    if (html) {
      htmlResources(source, page, collect, (css) => inspectStyle?.(file, css));
    } else {
      cssResources(source, (url, stylesheet) =>
        collect(url, page, stylesheet ? "stylesheet" : undefined),
      );
    }
  };
  for (const page of pages) {
    visit(page, true);
  }
  return stylesheets;
}

export function localResources(project: string, file: string) {
  const path = sourceFile(project, file);
  const dependencies = new Map<string, string>();
  if (!/\.(?:html?|css)$/iu.test(file)) {
    return dependencies;
  }
  const source = readFileSync(path, "utf8");
  const page = new URL(file, bundle);
  function check(raw: string, base: URL) {
    const resource = packageResource(raw, base);
    if (resource && !resource.file) {
      throw new Error(
        `${file}: ресурс «${resource.url}» отсутствует в публикации`,
      );
    }
    if (resource?.file) {
      dependencies.set(resource.file, resource.url);
    }
  }
  if (/\.css$/iu.test(file)) {
    cssResources(source, (url) => check(url, page));
  } else {
    htmlResources(source, page, check);
  }
  return dependencies;
}

export function validateResources(project: string, files: ReadonlySet<string>) {
  for (const file of files) {
    for (const [path, url] of localResources(project, file)) {
      if (!files.has(path)) {
        throw new Error(
          file + ": ресурс «" + url + "» отсутствует в публикации",
        );
      }
    }
  }
}
