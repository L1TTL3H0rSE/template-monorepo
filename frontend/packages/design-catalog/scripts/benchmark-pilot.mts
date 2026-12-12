import assert from "node:assert/strict";

import type { Browser, Page } from "playwright";

import { elapsed, summarize } from "./benchmark-metrics.mts";
import { isLocalShowcase } from "../src/accessibility-dev.mts";
import { requestDesignAudit } from "../src/auditRequest.ts";
import { settleDesignState } from "../src/capture.mts";

async function settled(page: Page, id: string, side: "nuxt" | "vue") {
  const native = side === "nuxt";
  await page.waitForFunction(
    ({ id, native }) => {
      if (native) {
        const state = document.querySelector<HTMLElement>(
          "[data-design-app-state]",
        )?.dataset;
        return (
          state?.designAppId === id && state.designAppState !== "connecting"
        );
      }
      const body = document
        .querySelector<HTMLIFrameElement>('iframe[data-feedback-side="vue"]')
        ?.contentDocument?.getElementById("frame")?.dataset;
      return (
        !!body?.designSelection &&
        JSON.parse(body.designSelection)[1] === id &&
        body.designRender !== "initializing"
      );
    },
    { id, native },
  );
  if (native) {
    assert.equal(
      await page
        .locator("[data-design-app-state]")
        .getAttribute("data-design-app-state"),
      "ready",
    );
  }
  const frame = page.frameLocator(
    native ? "iframe[data-design-native]" : 'iframe[data-feedback-side="vue"]',
  );
  await settleDesignState(frame);
  return frame.locator(":root").evaluate((body) => ({
    width: body.ownerDocument.defaultView!.innerWidth,
    height: body.ownerDocument.defaultView!.innerHeight,
    nodes: body.querySelectorAll("*").length,
  }));
}

export async function benchmarkPilot(
  browser: Browser,
  address: string,
  runs: number,
  next?: string,
) {
  const url = new URL(address);
  assert.ok(isLocalShowcase(url), "Нужна локальная dev-витрина");
  const marker = await fetch(new URL("__design_project.json", url), {
    signal: AbortSignal.timeout(8000),
    redirect: "error",
  });
  assert.ok(marker.ok, "Сервер витрины не отвечает");
  const project = (await marker.json()) as {
    id: string;
    development?: boolean;
  };
  assert.ok(
    project.development,
    "Пилот запускается только в локальной dev-витрине",
  );
  const params = new URLSearchParams(url.hash.slice(1));
  const id = params.get("frame");
  const side = params.get("runtime") === "nuxt" ? "nuxt" : "vue";
  const scenario = params.get("scenario");
  assert.ok(
    id && id !== next,
    "Нужна ссылка на состояние и отличающийся кадр для переключения",
  );
  assert.ok(
    !params.has("side") || params.get("side") === "vue",
    "Нужна ссылка на Vue или Nuxt",
  );
  const samples = [];
  for (let run = 1; run <= runs; run++) {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
    });
    try {
      const start = performance.now();
      await page.goto(url.href);
      const size = await settled(page, id, side);
      const firstMs = Math.round(performance.now() - start);
      const repeatMs = await elapsed(async () => {
        await page.reload();
        await settled(page, id, side);
      });
      const result: Record<string, number> = { firstMs, repeatMs };
      if (next) {
        const change = new URL(url);
        const target = new URLSearchParams(params);
        target.delete("scenario");
        target.delete("fixture");
        target.set("frame", next);
        change.hash = target.toString();
        result.switchMs = await elapsed(async () => {
          await page.goto(change.href);
          await settled(page, next, side);
        });
      }
      if (scenario) {
        result.scenarioMs = await elapsed(async () => {
          const report = await requestDesignAudit(
            url,
            {
              id,
              side,
              scenario,
              device: params.get("device") ?? undefined,
              fixture: params.get("fixture") ?? undefined,
              profile: params.get("profile") ?? undefined,
            },
            AbortSignal.timeout(45_000),
          );
          assert.ok(
            report.scenarioResult?.passed,
            "Сценарий пилота не пройден",
          );
          assert.equal(report.scenarioResult.kind, "assertion");
        });
      }
      console.log(
        JSON.stringify({
          pilot: project.id,
          run,
          id,
          side,
          scenario,
          next,
          ...size,
          ...result,
        }),
      );
      samples.push(result);
    } finally {
      await page.close();
    }
  }
  return summarize("pilot." + project.id, samples);
}
