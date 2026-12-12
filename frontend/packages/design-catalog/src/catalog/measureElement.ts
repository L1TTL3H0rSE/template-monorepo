import { styleMetrics, type StyleMetric } from "../liveProtocol";

type Metrics = Partial<Record<StyleMetric, number>>;

function ruleCandidates(node: HTMLElement) {
  const doc = node.ownerDocument;
  const tokens = new Set<string>();
  const candidates = new Set<string>();
  const inspect = (style: CSSStyleDeclaration, file?: string) => {
    if (file && /^[\w.-]{1,60}\.(?:vue|s?css|html)$/u.test(file)) {
      candidates.add(file);
    }
    for (const match of style.cssText.matchAll(
      /var\(\s*(--[a-z][a-z0-9-]{0,80})\b/gu,
    )) {
      tokens.add(match[1]!);
    }
  };
  const visit = (rules: CSSRuleList, file?: string) => {
    for (const rule of rules) {
      if ("selectorText" in rule && "style" in rule) {
        const style = rule as CSSStyleRule;
        if (node.matches(style.selectorText)) {
          inspect(style.style, file);
        }
      } else if ("cssRules" in rule) {
        if (
          "media" in rule &&
          !doc.defaultView?.matchMedia((rule as CSSMediaRule).media.mediaText)
            .matches
        ) {
          continue;
        }
        visit((rule as CSSGroupingRule).cssRules, file);
      }
    }
  };
  inspect(node.style);
  for (const sheet of doc.styleSheets) {
    const owner = sheet.ownerNode as HTMLElement | null;
    const source = owner?.dataset?.viteDevId ?? sheet.href;
    try {
      if (!sheet.disabled) {
        visit(sheet.cssRules, source?.split("?")[0]?.split(/[/\\]/u).at(-1));
      }
    } catch {
      // CSSOM закрывает стили другого origin. Значения computed доступны отдельно.
    }
  }
  return {
    tokens: [...tokens].slice(0, 12),
    candidates: [...candidates].slice(0, 5),
  };
}

function nextGap(node: HTMLElement, rect: DOMRect) {
  const next = node.nextElementSibling?.getBoundingClientRect();
  if (!next?.width || !next.height) {
    return;
  }
  if (rect.bottom <= next.top) {
    return next.top - rect.bottom;
  }
  if (rect.right <= next.left) {
    return next.left - rect.right;
  }
}

function textLines(node: HTMLElement) {
  const doc = node.ownerDocument;
  const range = doc.createRange();
  const text = doc.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  const rows = new Set<number>();
  for (let count = 0; text.nextNode(); count++) {
    if (count >= 100) {
      return;
    }
    if (!text.currentNode.nodeValue?.trim()) {
      continue;
    }
    range.selectNodeContents(text.currentNode);
    for (const rect of range.getClientRects()) {
      if (rect.height && rect.width) {
        rows.add(Math.round(rect.top));
      }
    }
  }
  return rows.size || undefined;
}

export function measureElement(node: HTMLElement) {
  const doc = node.ownerDocument;
  const rect = node.getBoundingClientRect();
  const style = doc.defaultView!.getComputedStyle(node);
  const metrics: Metrics = {};
  const measured = {
    width: rect.width,
    height: rect.height,
    x: rect.x,
    y: rect.y,
    lines: textLines(node),
    nextGap: nextGap(node, rect),
    overflowX: Math.max(0, node.scrollWidth - node.clientWidth),
    overflowY: Math.max(0, node.scrollHeight - node.clientHeight),
  };
  for (const key of styleMetrics) {
    const value =
      key in measured
        ? measured[key as keyof typeof measured]
        : Number.parseFloat(
            style.getPropertyValue(
              key.replace(/[A-Z]/gu, (c) => "-" + c.toLowerCase()),
            ),
          );
    if (value !== undefined && Number.isFinite(value)) {
      metrics[key] = Math.round(value * 100) / 100;
    }
  }
  const family = style.fontFamily
    .split(",")[0]!
    .trim()
    .replace(/^["']|["']$/gu, "");
  const declared = Array.from(doc.fonts).some(
    (font) => font.family.replace(/^["']|["']$/gu, "") === family,
  );
  const fontLoaded = declared
    ? doc.fonts.check(
        style.fontWeight + " " + style.fontSize + " " + JSON.stringify(family),
      )
    : undefined;
  return {
    metrics,
    family,
    fontLoaded,
    ...ruleCandidates(node),
  };
}
