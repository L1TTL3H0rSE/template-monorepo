import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Page } from "playwright";

import type { Capture } from "./review-report.mts";
import type { Comparison } from "./review-verdict.mts";
import { sha256 } from "../snapshot.mts";

export async function visibleLayout(page: Page, marker?: string) {
  const values = await page.evaluate((area) => {
    const root = area
      ? document.querySelector('[data-design-element="' + area + '"]')!
      : document.body;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const entries = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.textContent?.trim() || !node.parentElement) {
        continue;
      }
      const style = getComputedStyle(node.parentElement);
      if (style.visibility !== "visible") {
        continue;
      }
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const { x, y, width, height } of range.getClientRects()) {
        if (!width || !height) {
          continue;
        }
        entries.push([
          node.textContent.trim(),
          x,
          y,
          width,
          height,
          style.color,
          style.font,
          style.lineHeight,
        ]);
      }
    }
    const controls = Array.from(
      root.querySelectorAll(
        "button, a, input, select, textarea, img, [role=button]",
      ),
    );
    for (const element of controls) {
      const { x, y, width, height } = element.getBoundingClientRect();
      if (
        !width ||
        !height ||
        element.matches('[aria-hidden="true"][tabindex="-1"]')
      ) {
        continue;
      }
      const style = getComputedStyle(element);
      entries.push([
        element.localName,
        element.getAttribute("aria-label") ??
          (element instanceof HTMLInputElement && !element.labels?.length
            ? element.getAttribute("placeholder")
            : null),
        element.getAttribute("alt"),
        x,
        y,
        width,
        height,
        style.backgroundColor,
        style.color,
        style.borderRadius,
        style.font,
      ]);
    }
    // Vue может перенести диалог в body, а HTML — оставить его в форме.
    // Сравниваем видимые элементы в их координатах независимо от порядка узлов.
    return entries.map((entry) => JSON.stringify(entry)).sort();
  }, marker);
  return sha256(JSON.stringify(values));
}

// Декодируем только готовые снимки на пустой странице, вне контекста макета.
export async function compareImages(
  page: Page,
  dir: string,
  a?: Capture,
  b?: Capture,
): Promise<Comparison | undefined> {
  if (!a?.image || !b?.image) {
    return;
  }
  if (a.image === b.image) {
    return { equal: true };
  }
  const sameLayout = Boolean(
    a.layout &&
    a.layout === b.layout &&
    JSON.stringify(a.bounds) === JSON.stringify(b.bounds),
  );
  const sources = [a.image, b.image].map(
    (file) =>
      "data:image/png;base64," +
      readFileSync(join(dir, file)).toString("base64"),
  );
  return page.evaluate(
    async ({ urls, sameLayout }) => {
      const images = await Promise.all(
        urls.map(async (url) => {
          const image = new Image();
          image.src = url;
          await image.decode();
          return image;
        }),
      );
      const { width, height } = images[0]!;
      if (
        images[1]!.width !== width ||
        images[1]!.height !== height ||
        width * height > 16_777_216
      ) {
        return { equal: false, reason: "Проверьте размер снимков" };
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d", { willReadFrequently: true })!;
      const [left, right] = images.map((image) => {
        context.clearRect(0, 0, width, height);
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, width, height).data;
      });
      let maxDelta = 0;
      let changedPixels = 0;
      let leftmost = width,
        top = height,
        rightmost = -1,
        bottom = -1;
      for (let i = 0; i < left!.length; i += 4) {
        let delta = 0;
        for (let j = i; j < i + 4; j++) {
          delta = Math.max(delta, Math.abs(left![j]! - right![j]!));
        }
        if (delta) {
          changedPixels++;
          const x = (i / 4) % width;
          const y = Math.floor(i / 4 / width);
          leftmost = Math.min(leftmost, x);
          top = Math.min(top, y);
          rightmost = Math.max(rightmost, x);
          bottom = Math.max(bottom, y);
        }
        maxDelta = Math.max(maxDelta, delta);
      }
      const noise =
        sameLayout && maxDelta <= 1 && changedPixels <= width * height * 0.005;
      return {
        equal: noise,
        noise,
        changedPixels,
        maxDelta,
        region: changedPixels
          ? {
              x: leftmost,
              y: top,
              width: rightmost - leftmost + 1,
              height: bottom - top + 1,
            }
          : undefined,
        reason: sameLayout
          ? undefined
          : "Изменились текст, стили или геометрия",
      };
    },
    { urls: sources, sameLayout },
  );
}
