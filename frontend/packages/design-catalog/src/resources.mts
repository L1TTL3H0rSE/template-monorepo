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

function cssResources(css: string, collect: (url: string) => void) {
  const rules = postcss.parse(css);
  function urls(value: string) {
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
      collect(first.value);
    } else {
      urls(rule.params);
    }
  });
}

// Проверяем ресурсы относительно того же <base>, что и браузер в опубликованной странице.
function htmlResources(
  html: string,
  initialBase: URL,
  check: (url: string, base: URL) => void,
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
  const collect = (url: string) => check(url, base);
  for (const element of elements) {
    const tag = element.tagName;
    for (const key of [
      "src",
      "poster",
      ...(tag === "link" || tag === "image" || tag === "use" ? ["href"] : []),
    ]) {
      const url = attr(element, key);
      if (url) {
        collect(url);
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
      cssResources(`a{${style}}`, collect);
    }
    if (tag === "style") {
      cssResources(
        element.childNodes.map((n) => ("value" in n ? n.value : "")).join(""),
        collect,
      );
    }
  }
}

export function validateResources(project: string, files: ReadonlySet<string>) {
  for (const file of files) {
    const path = sourceFile(project, file);
    if (!/\.(?:html?|css)$/iu.test(file)) {
      continue;
    }
    const source = readFileSync(path, "utf8");
    const page = new URL(file, "https://showcase.invalid/bundle/");
    function check(raw: string, base: URL) {
      const url = raw.trim();
      if (
        !url ||
        url.startsWith("#") ||
        /^(?:[a-z][\w+.-]*:|\/\/)/iu.test(url)
      ) {
        return;
      }
      const resolved = new URL(url, base);
      if (resolved.origin !== page.origin) {
        return;
      }
      const prefix = "/bundle/";
      const target = decodeURIComponent(resolved.pathname.slice(prefix.length));
      if (!resolved.pathname.startsWith(prefix) || !files.has(target)) {
        throw new Error(`${file}: ресурс «${url}» отсутствует в публикации`);
      }
    }
    if (/\.css$/iu.test(file)) {
      cssResources(source, (url) => check(url, page));
    } else {
      htmlResources(source, page, check);
    }
  }
}
