import {
  parse,
  serializeOuter,
  type DefaultTreeAdapterTypes as Tree,
} from "parse5";

export const compositionFile =
  /^prototypes\/[a-z0-9-]+\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+(?:\.dc)?\.html$/u;

function elements(root: Tree.Node) {
  const result: Tree.Element[] = [];
  function visit(node: Tree.Node) {
    if ("tagName" in node) {
      result.push(node);
    }
    if ("childNodes" in node) {
      node.childNodes.forEach(visit);
    }
    if ("content" in node) {
      visit(node.content);
    }
  }
  visit(root);
  return result;
}
const attribute = (node: Tree.Element, name: string) =>
  node.attrs.find((attribute) => attribute.name === name)?.value;

// В библиотеку попадают только участки, которые автор явно разрешил повторять.
export function namedParts(html: string) {
  const result = new Map<string, string>();
  const duplicate = new Set<string>();
  for (const node of elements(parse(html, { sourceCodeLocationInfo: true }))) {
    const key = attribute(node, "data-composition");
    if (
      !key ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(key) ||
      key.length > 64 ||
      !node.sourceCodeLocation?.endTag
    ) {
      continue;
    }
    if (result.has(key)) {
      duplicate.add(key);
    }
    const label = attribute(node, "data-composition-label")?.trim() || key;
    result.set(key, label.slice(0, 120));
  }
  return [...result].flatMap(([part, label]) =>
    duplicate.has(part) ? [] : [{ part, label }],
  );
}

function part(html: string, key: string) {
  const matches = elements(
    parse(html, { sourceCodeLocationInfo: true }),
  ).filter((node) => attribute(node, "data-composition") === key);
  if (matches.length !== 1 || !matches[0]?.sourceCodeLocation?.endTag) {
    throw new Error("Нужна ровно одна композиция data-composition=" + key);
  }
  return matches[0];
}

// Вставляем только объявленный автором фрагмент. Не тянем скрипты, глобальные
// стили, запросы и файлы из соседнего варианта в новый документ.
export function compose(
  original: string,
  source: string,
  key: string,
  append: boolean,
  index: number,
) {
  const fragment = part(source, key);
  const items = elements(fragment);
  const copy = "copy-" + index + "-";
  const ids = new Set(items.flatMap((item) => attribute(item, "id") ?? []));
  for (const element of items) {
    if (
      [
        "style",
        "script",
        "iframe",
        "embed",
        "object",
        "base",
        "link",
        "meta",
      ].includes(element.tagName)
    ) {
      throw new Error(
        "Копируйте только самостоятельную разметку без скриптов и глобальных ресурсов.",
      );
    }
    for (const attr of element.attrs) {
      if (
        /^(on|src|poster|formaction|action|style)/iu.test(attr.name) ||
        (attr.name === "href" && !attr.value.startsWith("#"))
      ) {
        throw new Error("У композиции есть внешняя зависимость: " + attr.name);
      }
      if (!append) {
        continue;
      }
      if (
        ["id", "data-composition", "data-design-element"].includes(attr.name)
      ) {
        attr.value = copy + attr.value;
      } else if (
        [
          "aria-controls",
          "aria-labelledby",
          "aria-describedby",
          "aria-owns",
          "aria-details",
          "aria-activedescendant",
          "aria-errormessage",
          "aria-flowto",
          "popovertarget",
          "commandfor",
          "for",
          "list",
          "form",
          "headers",
        ].includes(attr.name)
      ) {
        attr.value = attr.value
          .split(/\s+/u)
          .map((id) => (ids.has(id) ? copy + id : id))
          .join(" ");
      } else if (attr.name === "href" && ids.has(attr.value.slice(1))) {
        attr.value = "#" + copy + attr.value.slice(1);
      }
    }
  }
  const position = append
    ? elements(parse(original, { sourceCodeLocationInfo: true })).find(
        (node) => node.tagName === "body",
      )?.sourceCodeLocation?.endTag?.startOffset
    : undefined;
  if (append && position === undefined) {
    throw new Error("В родительском макете нет закрывающего body.");
  }
  if (append && fragment.tagName === "main") {
    fragment.tagName = "section";
    for (const child of items.filter((node) => node.tagName === "h1")) {
      child.tagName = "h2";
    }
  }
  const target = append ? undefined : part(original, key).sourceCodeLocation;
  const start = target?.startOffset ?? position!;
  const end = target?.endOffset ?? position!;
  const combined =
    original.slice(0, start) + serializeOuter(fragment) + original.slice(end);
  const seen = new Set<string>();
  for (const node of elements(parse(combined))) {
    const id = attribute(node, "id");
    if (id && seen.has(id)) {
      throw new Error("В итоговом документе повторяется id=" + id);
    }
    if (id) {
      seen.add(id);
    }
  }
  return combined;
}
