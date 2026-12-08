import type { FigmaReference } from "../figma";
import { validSize, type Viewport } from "../viewports";

export interface ComparisonSource {
  id: string;
  label: string;
  src: string;
  figma?: FigmaReference;
}

export type ComparisonSide = {
  source: string;
  viewport: Viewport;
  area?: string;
  bounds?: { x: number; y: number; width: number; height: number };
  scroll?: [number, number];
  exception?: string;
};

export type ComparisonState = {
  version: 1;
  context: string;
  sides: [ComparisonSide, ComparisonSide];
  fullPage: boolean;
  overlay: boolean;
  opacity: number;
  zoom: number;
  sync: boolean;
};

export function comparisonSourceKey(source: ComparisonSource, base: string) {
  const url = new URL(source.src, base);
  const reference = source.figma;
  return JSON.stringify([
    source.id,
    url.origin === new URL(base).origin
      ? url.pathname + url.search + url.hash
      : url.href,
    reference && [
      reference.file,
      reference.node,
      reference.revision,
      reference.width,
      reference.snapshot,
      reference.exception,
      reference.approval?.source,
      reference.approval?.date,
    ],
  ]);
}

export function readComparison(
  raw: string,
  context: string,
  sources: ComparisonSource[],
  base: string,
): ComparisonState {
  if (raw.length > 32_000) {
    throw new Error("Сохранённое сравнение слишком большое.");
  }
  const input = JSON.parse(raw);
  if (!input || input.version !== 1 || input.context !== context) {
    throw new Error(
      "Сравнение относится к другому фрейму, набору данных или ревизии.",
    );
  }
  const known = new Map(
    sources.map((source) => [comparisonSourceKey(source, base), source]),
  );
  if (
    !Array.isArray(input.sides) ||
    input.sides.length !== 2 ||
    !input.sides.every(
      (side: unknown) =>
        side &&
        typeof side === "object" &&
        "source" in side &&
        typeof side.source === "string" &&
        known.has(side.source),
    )
  ) {
    throw new Error("Один из источников изменился. Выберите его заново.");
  }
  function side(value: ComparisonSide): ComparisonSide {
    const source = known.get(value.source)!;
    if (!value.viewport || !validSize(value.viewport)) {
      throw new Error("Недопустимый размер области сравнения.");
    }
    const local =
      !source.figma &&
      new URL(source.src, base).origin === new URL(base).origin;
    const { width, height } = value.viewport;
    const area =
      typeof value.area === "string" && value.area.length <= 160
        ? value.area.trim()
        : undefined;
    const exception =
      typeof value.exception === "string" && value.exception.length <= 1000
        ? value.exception.trim()
        : undefined;
    const scroll =
      Array.isArray(value.scroll) &&
      value.scroll.length === 2 &&
      value.scroll.every(
        (offset) =>
          typeof offset === "number" &&
          Number.isFinite(offset) &&
          offset >= 0 &&
          offset <= 10_000_000,
      )
        ? ([value.scroll[0]!, value.scroll[1]!] as [number, number])
        : undefined;
    const bounds = value.bounds;
    const finiteBounds =
      bounds &&
      [bounds.x, bounds.y, bounds.width, bounds.height].every(
        Number.isFinite,
      ) &&
      bounds.width > 0 &&
      bounds.height > 0
        ? {
            x: bounds.x,
            y: bounds.y,
            width: bounds.width,
            height: bounds.height,
          }
        : undefined;
    return {
      source: value.source,
      viewport: { width, height },
      area: local ? area : undefined,
      bounds: finiteBounds,
      scroll: local ? scroll : undefined,
      exception,
    };
  }
  if (
    ![input.fullPage, input.overlay, input.sync].every(
      (flag) => typeof flag === "boolean",
    ) ||
    !Number.isInteger(input.opacity) ||
    input.opacity < 0 ||
    input.opacity > 100 ||
    !Number.isInteger(input.zoom) ||
    input.zoom < 25 ||
    input.zoom > 100 ||
    input.zoom % 5 !== 0
  ) {
    throw new Error("Некорректные параметры сравнения.");
  }
  return {
    version: 1,
    context,
    sides: [side(input.sides[0]), side(input.sides[1])],
    fullPage: input.fullPage,
    overlay: input.overlay,
    opacity: input.opacity,
    zoom: input.zoom,
    sync: input.sync,
  };
}
