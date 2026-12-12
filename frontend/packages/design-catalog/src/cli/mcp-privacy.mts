import { parse, type DefaultTreeAdapterTypes } from "parse5";

import { privateMarkup, privateScene } from "../capturePrivacy.ts";

export function htmlPreview(html: string) {
  const nodes: DefaultTreeAdapterTypes.ChildNode[] = [
    ...parse(html).childNodes,
  ];
  for (const node of nodes) {
    if ("attrs" in node && privateMarkup(node.tagName, node.attrs)) {
      return { unavailable: privateScene };
    }
    if ("content" in node) {
      nodes.push(...node.content.childNodes);
    }
    if ("childNodes" in node) {
      nodes.push(...node.childNodes);
    }
  }
  return { html: html.slice(0, 6000), truncated: html.length > 6000 };
}

export function clientJson(data: object) {
  return JSON.stringify(data, (_, value: unknown) => {
    if (
      value &&
      typeof value === "object" &&
      "action" in value &&
      (value.action === "fill" || value.action === "value")
    ) {
      return { ...value, value: "…" };
    }
    return value;
  });
}
