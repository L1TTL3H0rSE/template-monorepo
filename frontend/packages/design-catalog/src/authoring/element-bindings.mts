import { parse as parseHtml, type DefaultTreeAdapterTypes } from "parse5";
import postcss from "postcss";
import { babelParse, parse as parseVue } from "vue/compiler-sfc";

import { safeMarker } from "../liveProtocol.ts";

type Element = DefaultTreeAdapterTypes.Element;
export type SourceElement = { marker?: string; id?: string };
const attr = (node: Element, name: string) =>
  node.attrs.find((attribute) => attribute.name === name)?.value;

function marker(expression: string) {
  try {
    const statement = babelParse("(" + expression + ")", {
      plugins: ["typescript"],
    }).program.body[0];
    if (
      statement?.type !== "ExpressionStatement" ||
      statement.expression.type !== "ObjectExpression"
    ) {
      return;
    }
    for (const property of statement.expression.properties) {
      if (
        property.type === "ObjectProperty" &&
        !property.computed &&
        property.key.type === "Identifier" &&
        property.key.name === "element" &&
        property.value.type === "StringLiteral"
      ) {
        return property.value.value;
      }
    }
  } catch {
    // У динамического выражения нет однозначной связи с узлом.
  }
}

export function vueBinding(code: string, key: SourceElement) {
  const { descriptor, errors } = parseVue(code);
  const nodes = [...(descriptor.template?.ast?.children ?? [])];
  if (errors.length || (!key.marker && !key.id)) {
    return;
  }
  const matches = [];
  for (const node of nodes) {
    if (!("tag" in node)) {
      continue;
    }
    nodes.push(...node.children);
    for (const prop of node.props) {
      const value = "value" in prop ? prop.value?.content : undefined;
      const found = key.marker
        ? (prop.name === "data-design-element" && value === key.marker) ||
          (prop.name === "design-frame" &&
            "exp" in prop &&
            prop.exp &&
            marker(prop.exp.loc.source) === key.marker)
        : prop.name === "id" && value === key.id;
      if (found) {
        matches.push({ tag: node.tag, line: prop.loc.start.line });
      }
    }
  }
  return matches.length === 1 ? matches[0] : undefined;
}

export function htmlBinding(code: string, key: SourceElement) {
  const nodes: DefaultTreeAdapterTypes.ChildNode[] = [
    ...parseHtml(code, { sourceCodeLocationInfo: true }).childNodes,
  ];
  const elements: Element[] = [];
  for (const node of nodes) {
    if ("tagName" in node) {
      elements.push(node);
      if (node.tagName !== "template") {
        nodes.push(...node.childNodes);
      }
    }
  }
  const name = key.marker ? "data-design-element" : "id";
  const value = safeMarker(key.marker ?? key.id);
  const found = elements.filter((node) => value && attr(node, name) === value);
  const node = found.length === 1 ? found[0] : undefined;
  const location = node?.sourceCodeLocation?.startTag;
  const selector =
    value && node && location ? "[" + name + '="' + value + '"]' : undefined;
  const root = elements.find((el) => el.tagName === "html");
  const head = elements.find((el) => el.tagName === "head");
  const slots = elements.filter(
    (el) =>
      el.tagName === "style" && attr(el, "data-design-spacing") !== undefined,
  );
  const slot = slots[0]?.sourceCodeLocation;
  const editable = !!(
    selector &&
    head?.sourceCodeLocation?.endTag &&
    (!slots.length ||
      (slots.length === 1 &&
        slot?.startTag &&
        slot.endTag &&
        slots[0]?.parentNode === head))
  );
  const styles = elements.flatMap((el) => {
    const href = attr(el, "href");
    return el.tagName === "link" &&
      attr(el, "rel") === "stylesheet" &&
      href &&
      /^[\w./-]+\.css$/u.test(href)
      ? [href]
      : [];
  });
  return {
    editable,
    stateful: !!root && attr(root, "data-design-entry") !== undefined,
    line: location?.startLine,
    styles,
    fragment:
      node && location && value
        ? "<" + node.tagName + " " + name + '="' + value + '">'
        : undefined,
    change(property: string, token: string, entry?: string) {
      if (
        !editable ||
        !selector ||
        (entry && !safeMarker(entry)) ||
        !/^(?:gap|(?:padding|margin)-(?:block|inline)-(?:start|end))$/u.test(
          property,
        ) ||
        !/^spacing-[a-z0-9-]+$/u.test(token)
      ) {
        throw new Error("Нет однозначной цели для правки отступа.");
      }
      const owner = entry
        ? ':root[data-design-entry="' + entry + '"]'
        : ":root";
      const target = owner + " " + selector;
      const end = head!.sourceCodeLocation!.endTag!.startOffset;
      const start = slot?.startTag?.endOffset ?? end;
      const after = slot?.endTag?.startOffset ?? end;
      const sheet = postcss.parse(code.slice(start, after));
      const rules = sheet.nodes.filter(
        (rule) => rule.type === "rule" && rule.selector === target,
      );
      const rule = rules[0];
      const declarations =
        rule?.type === "rule"
          ? rule.nodes.filter(
              (decl) => decl.type === "decl" && decl.prop === property,
            )
          : [];
      const current = declarations[0];
      const next = "var(--" + token + ")";
      if (
        rules.length > 1 ||
        declarations.length > 1 ||
        (current?.type === "decl" &&
          (current.important ||
            !/^var\(--spacing-[a-z0-9-]+\)$/u.test(current.value)))
      ) {
        throw new Error(
          "В правиле есть авторские изменения. Проверьте его вручную.",
        );
      }
      if (current?.type === "decl") {
        if (current.value === next) {
          throw new Error("Этот отступ уже назначен.");
        }
        current.value = next;
      } else if (rule?.type === "rule") {
        rule.append({ prop: property, value: next });
      } else {
        sheet.append(target + " { " + property + ": " + next + "; }");
      }
      const css = sheet.toString();
      const text = slot
        ? css
        : "  <style data-design-spacing>\n    " + css + "\n  </style>\n";
      return code.slice(0, start) + text + code.slice(after);
    },
  };
}
