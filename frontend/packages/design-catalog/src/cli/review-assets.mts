import { parse, type DefaultTreeAdapterTypes as Tree } from "parse5";
import ts from "typescript";

import { sha256 } from "../snapshot.mts";

const entry = "opendesign-build/frame.html";
const chunk = /^opendesign-build\/assets\/([\w.-]+)-[\w-]{8}\.(js|css)$/u;

// Имя без хеша однозначно только внутри одной проверенной сборки.
// Если сборщик оставил две версии одного модуля, сравниваем обе буквально.
function uniqueChunks(files: Record<string, string>) {
  const names = new Map<string, string>();
  const paths = new Map<string, string>();
  for (const path of Object.keys(files)) {
    const match = chunk.exec(path);
    if (!match) {
      continue;
    }
    const key = "vite:" + match[1] + "." + match[2];
    const previous = names.get(key);
    if (previous) {
      paths.delete(previous);
    } else {
      names.set(key, path);
      paths.set(path, key);
    }
  }
  return paths;
}

type Reference = (start: number, value: string) => void;

function entryLinks(code: string, take: Reference) {
  const nodes: Tree.ChildNode[] = [
    ...parse(code, { sourceCodeLocationInfo: true }).childNodes,
  ];
  for (const node of nodes) {
    if (!("tagName" in node)) {
      continue;
    }
    nodes.push(...node.childNodes);
    const attr = (name: string) =>
      node.attrs.find((a) => a.name === name)?.value;
    const script = node.tagName === "script" && attr("type") === "module";
    const link =
      node.tagName === "link" &&
      ["modulepreload", "stylesheet"].includes(attr("rel") ?? "");
    if (script || link) {
      const key = script ? "src" : "href";
      const value = attr(key);
      const location = node.sourceCodeLocation?.attrs?.[key];
      if (value && location) {
        const offset = code.indexOf(value, location.startOffset);
        if (offset >= 0 && offset + value.length <= location.endOffset) {
          take(offset, value);
        }
      }
    }
  }
}

// Только служебный список Vite в начале файла. При другой форме генерации
// остаётся строгое сравнение, строки и массивы самого приложения неприкосновенны.
const preload = "const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=";
function moduleLinks(code: string, take: Reference) {
  const file = ts.createSourceFile("frame.js", code, ts.ScriptTarget.Latest);
  function literal(node?: ts.Node) {
    if (node && ts.isStringLiteralLike(node)) {
      take(node.getStart(file) + 1, node.text);
    }
  }
  function visit(node: ts.Node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      literal(node.moduleSpecifier);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword
    ) {
      literal(node.arguments[0]);
    } else if (
      ts.isArrayLiteralExpression(node) &&
      node.pos === preload.length &&
      code.startsWith(preload)
    ) {
      node.elements.forEach(literal);
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
}

export function reviewResources(
  files: Record<string, string>,
  read: (path: string) => Buffer,
) {
  const names = uniqueChunks(files);
  const cache = new Map<string, string>();

  // Общий загрузчик меняется при пересборке даже неоткрытого экрана.
  // Сравниваем его импорты по имени, а каждый реально загруженный файл — по содержимому.
  function digest(path: string) {
    const raw = files[path]!;
    if (path !== entry && (!names.has(path) || !path.endsWith(".js"))) {
      return raw;
    }
    const bytes = read(path);
    if (sha256(bytes) !== raw) {
      throw new Error("Содержимое ревизии изменено: " + path);
    }
    const code = bytes.toString("utf8");
    const directory = path.slice(0, path.lastIndexOf("/") + 1);
    const links: [number, string, string][] = [];
    const scan = path === entry ? entryLinks : moduleLinks;
    scan(code, (start, value) => {
      if (!value.startsWith("./") || !code.startsWith(value, start)) {
        return;
      }
      const target = names.get(directory + value.slice(2));
      if (target) {
        links.push([start, value, target]);
      }
    });
    if (!links.length || !Buffer.from(code).equals(bytes)) {
      return raw;
    }
    const parts: string[] = [];
    let cursor = 0;
    for (const [offset, value, target] of links.sort(([a], [b]) => a - b)) {
      parts.push(code.slice(cursor, offset), target);
      cursor = offset + value.length;
    }
    parts.push(code.slice(cursor));
    return sha256(JSON.stringify(parts));
  }

  return (side: "html" | "vue", requested: ReadonlySet<string>) => {
    if (side === "html") {
      return [...requested].sort().map((path) => [path, files[path]]);
    }
    const resources = [...requested].map((path) => {
      if (!cache.has(path)) {
        cache.set(path, digest(path));
      }
      return [names.get(path) ?? path, cache.get(path)!] as const;
    });
    return resources.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  };
}
