import type { Page } from "playwright";

import type { Capture, ReviewRow } from "./review-report.mts";
import { sha256 } from "../snapshot.mts";

interface Measurement {
  id: string;
  role: string;
  box: number[];
  label: string;
  text: string;
  lines: number;
  css: Record<string, string>;
}
export type Observation = {
  on: string;
  group:
    | "structure"
    | "name"
    | "text"
    | "wrap"
    | "gap"
    | "style"
    | "size"
    | "position"
    | "scenario"
    | "accessibility"
    | "pixels";
  property: string;
  before: string;
  after: string;
  tokens?: string[];
};
export interface MeasurementSet {
  elements: Measurement[];
  colors: Record<string, string[]>;
  limited: boolean;
}
const captures = new WeakMap<Capture, MeasurementSet>();

export async function inspectLayout(
  page: Page,
  marker?: string,
): Promise<MeasurementSet> {
  const raw = await page.evaluate((area) => {
    const root = area
      ? document.querySelector<HTMLElement>(
          '[data-design-element="' + area + '"]',
        )!
      : document.body;
    const colors: Record<string, string[]> = {};
    const vars = getComputedStyle(document.documentElement);
    const probe = document.createElement("span");
    probe.hidden = true;
    document.body.append(probe);
    try {
      for (const name of Array.from(vars)) {
        if (!/^--[a-z][\w-]{0,80}(?:color|-spacing-\d+)$/u.test(name)) {
          continue;
        }
        const value = vars.getPropertyValue(name).trim();
        const prop = name.endsWith("color") ? "color" : "width";
        if (!CSS.supports(prop, value)) {
          continue;
        }
        probe.style.setProperty(prop, value);
        const computed = getComputedStyle(probe).getPropertyValue(prop);
        (colors[computed] ??= []).push(name);
      }
    } finally {
      probe.remove();
    }
    const elements: Measurement[] = [];
    const counts = new Map<string, number>();
    let limited = false;
    for (const node of [root, ...root.querySelectorAll<HTMLElement>("*")]) {
      if (elements.length >= 1600) {
        limited = true;
        break;
      }
      if (
        !(node instanceof HTMLElement) ||
        node.hidden ||
        node.matches('script,style,[aria-hidden="true"][tabindex="-1"]')
      ) {
        continue;
      }
      const { x, y, width, height } = node.getBoundingClientRect();
      if (!width || !height) {
        continue;
      }
      const style = getComputedStyle(node);
      if (style.visibility !== "visible") {
        continue;
      }
      const tag = node.localName;
      const named = node.matches(
        "input,textarea,select,button,a[href],img,[role]",
      );
      const direct = [...node.childNodes].filter(
        (n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim(),
      );
      const gap = style.rowGap !== "normal" || style.columnGap !== "normal";
      if (
        !named &&
        !direct.length &&
        !gap &&
        !node.hasAttribute("data-design-element") &&
        !node.classList.length
      ) {
        continue;
      }
      const role = node.getAttribute("role") ?? (tag === "a" ? "link" : tag);
      const component = [...node.classList].find((name) =>
        /^[a-z][a-z0-9_-]{1,60}$/u.test(name),
      );
      const semantic = node.dataset.designElement;
      const target = (named ? role : (component ?? semantic ?? role)).slice(
        0,
        90,
      );
      const count = (counts.get(target) ?? 0) + 1;
      counts.set(target, count);
      let lines = 0;
      for (const child of direct) {
        const range = document.createRange();
        range.selectNodeContents(child);
        lines += range.getClientRects().length;
      }
      const label = (
        node
          .getAttribute("aria-labelledby")
          ?.split(/\s+/u)
          .map((id) => document.getElementById(id)?.textContent)
          .join(" ") ||
        node.getAttribute("aria-label") ||
        node.getAttribute("alt") ||
        (node instanceof HTMLInputElement ||
        node instanceof HTMLTextAreaElement ||
        node instanceof HTMLSelectElement
          ? [...(node.labels ?? [])].map((item) => item.textContent).join(" ")
          : named
            ? node.innerText
            : "") ||
        ""
      ).trim();
      const text = direct.map((n) => n.textContent?.trim()).join(" ");
      elements.push({
        id: target + "[" + count + "]",
        role,
        box: [x, y, width, height],
        label,
        text,
        lines,
        css: {
          gap: style.gap,
          color: style.color,
          background: style.backgroundColor,
          padding: style.padding,
          radius: style.borderRadius,
          weight: style.fontWeight,
          size: style.fontSize,
          lineHeight: style.lineHeight,
        },
      });
    }
    return { elements, colors, limited };
  }, marker);
  // Для сравнения достаточно факта изменения. Содержимое полей и текст узлов
  // не публикуются и не участвуют в группировке по имени пользователя.
  for (const node of raw.elements) {
    if (node.label) {
      node.label = sha256(node.label);
    }
    if (node.text) {
      node.text = sha256(node.text);
    }
  }
  return raw;
}
export function attachLayout(capture: Capture, layout: MeasurementSet) {
  captures.set(capture, layout);
  return capture;
}

export function differences(before: MeasurementSet, after: MeasurementSet) {
  const changes: Observation[] = [];
  const a = new Map(before.elements.map((node) => [node.id, node]));
  const b = new Map(after.elements.map((node) => [node.id, node]));
  for (const id of new Set([...a.keys(), ...b.keys()])) {
    const from = a.get(id);
    const to = b.get(id);
    if (!from || !to) {
      changes.push({
        on: id,
        group: "structure",
        property: "Элемент",
        before: from?.role ?? "нет",
        after: to?.role ?? "нет",
      });
      continue;
    }
    if (from.role !== to.role) {
      changes.push({
        on: id,
        group: "structure",
        property: "Роль",
        before: from.role,
        after: to.role,
      });
    }
    if (from.label !== to.label) {
      changes.push({
        on: id,
        group: "name",
        property: "Доступное имя",
        before: from.label ? "есть" : "нет",
        after: !to.label ? "нет" : from.label ? "изменено" : "есть",
      });
    }
    if (from.text !== to.text) {
      changes.push({
        on: id,
        group: "text",
        property: "Текст",
        before: from.text ? "есть" : "нет",
        after: !to.text ? "нет" : from.text ? "изменён" : "есть",
      });
    } else if (from.lines !== to.lines) {
      changes.push({
        on: id,
        group: "wrap",
        property: "Строк текста",
        before: String(from.lines),
        after: String(to.lines),
      });
    }
    for (const [property, oldValue] of Object.entries(from.css)) {
      const next = to.css[property]!;
      if (next === oldValue) {
        continue;
      }
      const tokens = (before.colors[oldValue] ?? []).filter((token) =>
        after.colors[next]?.includes(token),
      );
      changes.push({
        on: id,
        group: property === "gap" ? "gap" : "style",
        property,
        before: oldValue,
        after: next,
        ...(tokens.length ? { tokens } : {}),
      });
    }
    for (const [index, property] of ["x", "y", "width", "height"].entries()) {
      if (from.box[index] !== to.box[index]) {
        changes.push({
          on: id,
          group: index > 1 ? "size" : "position",
          property,
          before: String(from.box[index]),
          after: String(to.box[index]),
        });
      }
    }
  }
  const ranks = [
    "name",
    "gap",
    "wrap",
    "text",
    "structure",
    "style",
    "size",
    "position",
  ];
  changes.sort(
    (one, two) => ranks.indexOf(one.group) - ranks.indexOf(two.group),
  );
  return {
    changes: changes.slice(0, 64),
    total: changes.length,
    limited: before.limited || after.limited || changes.length > 64,
  };
}

export function explain(before?: Capture, after?: Capture, samePixels = false) {
  if (!before || !after) {
    return;
  }
  const from = captures.get(before);
  const to = captures.get(after);
  if (!from || !to) {
    return;
  }
  if (samePixels || before.image === after.image) {
    // Потеря aria-label не меняет изображение. При совпадении пикселей
    // сверяем только именованные контролы на тех же местах, без обёрток Vue.
    const controls = (capture: MeasurementSet) => ({
      ...capture,
      elements: capture.elements
        .filter((node) =>
          [
            "button",
            "input",
            "select",
            "textarea",
            "link",
            "checkbox",
            "switch",
            "radio",
            "textbox",
          ].includes(node.role),
        )
        .map(({ box, role, label }) => ({
          id: role + "@" + box.map(Math.round).join(","),
          role,
          box: [],
          label,
          text: "",
          lines: 0,
          css: {},
        })),
    });
    const result = differences(controls(from), controls(to));
    return result.total ? result : undefined;
  }
  return differences(from, to);
}
export type Diagnostic = ReturnType<typeof differences>;

export function reviewGroups(rows: ReviewRow[]) {
  const groups = new Map<
    string,
    { id: string; title: string; keys: Set<string> }
  >();
  function add(row: ReviewRow, title: string) {
    const id = sha256(title).slice(0, 16);
    if (!groups.has(id)) {
      groups.set(id, { id, title, keys: new Set() });
    }
    groups.get(id)!.keys.add(row.key);
  }
  for (const row of rows) {
    if (row.verdict.currentFailure) {
      for (const cap of [row.html, row.vue]) {
        for (const failure of cap?.violations ?? []) {
          add(row, "Доступность · " + failure.rule);
        }
        if (cap?.scenario?.passed === false) {
          add(row, "Сценарий · " + cap.scenario.id);
        }
      }
    }
    for (const [side, hints] of Object.entries(row.differences ?? {})) {
      if (!hints) {
        continue;
      }
      const label =
        side === "design"
          ? "HTML"
          : side === "implementation"
            ? "Vue"
            : "Между сторонами";
      const principal = hints.changes.filter(
        (change) => change.group !== "position" && change.group !== "size",
      );
      const selected = principal.length ? principal : hints.changes;
      for (const change of selected.slice(0, 6)) {
        const element = change.tokens?.length
          ? change.tokens.join(", ")
          : change.on.replace(/\[\d+\]$/u, "");
        add(
          row,
          [
            label,
            element,
            change.property,
            change.before + " → " + change.after,
          ].join(" · "),
        );
      }
    }
  }
  return [...groups.values()]
    .map(({ keys, ...record }) => ({ ...record, keys: [...keys] }))
    .sort((a, b) => b.keys.length - a.keys.length || a.id.localeCompare(b.id));
}
