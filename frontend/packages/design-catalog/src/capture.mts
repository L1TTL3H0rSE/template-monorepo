import { randomUUID } from "node:crypto";

import type { BrowserContext, BrowserContextOptions, Page } from "playwright";

import type { AuditSelection } from "./accessibility.mts";
import { applyAppearance } from "./appearance.ts";
import { privateCaptureSelector, privateScene } from "./capturePrivacy.ts";
import { safeScreen } from "./liveProtocol.ts";
import type { CaptureProfile } from "./profiles.ts";
import type { ArtifactTarget } from "./references.ts";
import type { Viewport } from "./viewports.ts";

export async function assertSafeCapture(page: Page) {
  for (const frame of page.frames()) {
    if (await frame.locator(privateCaptureSelector).count()) {
      throw new Error(privateScene);
    }
  }
}

export function captureContextOptions(
  { width, height }: Viewport,
  profile?: CaptureProfile,
): BrowserContextOptions {
  const dpr = profile?.deviceScaleFactor ?? 1;
  if (width * height * dpr * dpr > 16_777_216) {
    throw new Error(
      "С учётом DPR снимок превышает 16 Мп. Уменьшите размер или DPR.",
    );
  }
  return {
    viewport: { width, height },
    deviceScaleFactor: dpr,
    serviceWorkers: "block",
    locale: profile?.locale ?? "ru-RU",
    timezoneId: profile?.timezoneId ?? "UTC",
    reducedMotion: profile?.reducedMotion ?? "reduce",
    colorScheme: profile?.colorScheme ?? "light",
  };
}
export async function installProfile(
  context: BrowserContext,
  profile?: CaptureProfile,
) {
  if (!profile) {
    return;
  }
  // В Nuxt целевой экран лежит во вложенном документе. Скрипт контекста
  // применится и там, и после каждой штатной навигации.
  await context.addInitScript({
    content:
      "(() => {const set = () => (" +
      applyAppearance.toString() +
      ")(document.documentElement," +
      JSON.stringify({ profile }) +
      ");" +
      "if (document.documentElement) {set();} else {const observer=new MutationObserver(()=>{if(document.documentElement){observer.disconnect();set();}});observer.observe(document,{childList:true});}" +
      "document.addEventListener('DOMContentLoaded', set, {once:true});})();",
  });
}

export async function settleDesignState(
  page: Pick<Page, "locator">,
  selection?: string,
) {
  const ready = await page
    .locator(":root")
    .evaluate(async (root, selection) => {
      const document = root.ownerDocument;
      await document.fonts.ready;
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      const data = document.getElementById("frame")?.dataset;
      return (
        (!selection || data?.designSelection === selection) &&
        (!data?.designSelection || data.designRender === "ready")
      );
    }, selection);
  if (!ready) {
    throw new Error("Выбранный Vue-фрейм не загрузился.");
  }
}

export async function openDesignState(
  page: Page,
  url: URL,
  { side, id, fixture }: Pick<AuditSelection, "side" | "id" | "fixture">,
  target?: Pick<ArtifactTarget, "clock" | "ready" | "timeoutMs">,
  { legacy = false } = {},
) {
  const destination = new URL(url);
  const generation = randomUUID();
  if (side === "vue" && !legacy) {
    destination.searchParams.set("capture", generation);
  }
  await page.clock.setFixedTime(
    new Date(target?.clock ?? "2026-01-01T00:00:00Z"),
  );
  const response = await page.goto(destination.href);
  if (!response?.ok()) {
    throw new Error("Не удалось открыть выбранную сторону.");
  }
  if (side === "nuxt") {
    await page.waitForFunction(
      (id) => {
        const data = document.querySelector<HTMLElement>(
          "[data-design-app-state]",
        )?.dataset;
        return data?.designAppId === id && data.designAppState !== "connecting";
      },
      id,
      { timeout: 22_000 },
    );
    if (!(await page.locator('[data-design-app-state="ready"]').count())) {
      const observed = safeScreen(
        (await page
          .locator("[data-design-app-state]")
          .getAttribute("data-design-unexpected-frame")) ?? undefined,
      );
      if (observed) {
        throw new Error(`Nuxt открыл ${observed} вместо ${id}.`);
      }
      throw new Error("Не удалось загрузить выбранный маршрут Nuxt.");
    }
    return settleDesignState(page.frameLocator("iframe[data-design-native]"));
  }
  if (side === "html") {
    const marker = target?.ready;
    await page
      .locator(marker ? '[data-design-ready="' + marker + '"]' : "body > *")
      .first()
      .waitFor({ state: "attached", timeout: target?.timeoutMs });
  } else if (legacy) {
    await page.locator("#frame > *").first().waitFor({ state: "attached" });
    if (await page.getByRole("heading", { name: "Фрейм недоступен" }).count()) {
      throw new Error("Выбранный Vue-фрейм не загрузился.");
    }
  } else {
    const selection = JSON.stringify([generation, id, fixture ?? ""]);
    await page.waitForFunction((key) => {
      const data = document.getElementById("frame")?.dataset;
      return (
        data?.designSelection === key &&
        (data.designRender === "ready" || data.designRender === "failed")
      );
    }, selection);
    return settleDesignState(page, selection);
  }
  await settleDesignState(page);
}
