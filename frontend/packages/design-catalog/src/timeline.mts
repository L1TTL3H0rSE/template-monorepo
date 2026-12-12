import type { Page } from "playwright";

import { assertSafeCapture } from "./capture.mts";
import { runScenario } from "./runScenario.mts";
import type { DesignScenario, MotionPhase } from "./scenarios.ts";

export type TimelineResult = {
  scenario: string;
  title: string;
  mode: "timeline";
  sides: { html: MotionRun; vue: MotionRun };
};
type MotionRun = Awaited<ReturnType<typeof captureTimeline>>;
type MotionFrame = MotionPhase &
  Awaited<ReturnType<typeof observeMotion>> & {
    screenshot: string;
    elapsedMs: number;
    controlled: boolean;
  };

function observeMotion(page: Page) {
  return page.evaluate(() => {
    const count = (selector: string) =>
      Array.from(document.querySelectorAll(selector)).filter(
        (node) =>
          node.getClientRects().length > 0 &&
          !node.closest('[hidden],[aria-hidden="true"]') &&
          getComputedStyle(node).visibility === "visible",
      ).length;
    return {
      busy: count('[aria-busy="true"]'),
      alerts: count('[role="alert"]'),
      dialogs: count('dialog[open],[role="dialog"]'),
      focus: document.activeElement?.localName ?? "none",
      height: Math.round(
        (
          document.querySelector("main") ?? document.body
        ).getBoundingClientRect().height,
      ),
    };
  });
}

/**
 * Отсчёт начинается после готовности фрейма. Время между действиями двигают
 * только явно заданные фазы, а не длительность скриншота или проверки.
 */
export async function captureTimeline(
  page: Page,
  scenario: DesignScenario,
  signal: AbortSignal,
) {
  const { timeline } = scenario;
  if (!timeline || !scenario.htmlReplay) {
    throw new Error("Переход требует интерактивного HTML и контрольных фаз.");
  }
  const start = await page.evaluate(() => Date.now());
  await page.clock.install({ time: new Date(start - 60_000) });
  await page.clock.pauseAt(new Date(start));
  // Playwright Clock управляет таймерами JS. Для анимаций документа
  // отдельно задаём currentTime. Неподдерживаемые шкалы помечаем в кадре.
  const starts = await page.evaluateHandle(
    () => new WeakMap<Animation, number>(),
  );
  const frames: MotionFrame[] = [];
  let elapsedMs = 0;
  const seek = () =>
    page.evaluate(
      ({ starts, now }) => {
        let supported = true;
        for (const animation of document.getAnimations()) {
          if (animation.playState === "paused" && !starts.has(animation)) {
            continue;
          }
          if (
            animation.timeline !== document.timeline ||
            animation.playbackRate !== 1
          ) {
            supported = false;
            continue;
          }
          try {
            if (!starts.has(animation)) {
              animation.pause();
              starts.set(animation, now);
            }
            animation.currentTime = now - starts.get(animation)!;
          } catch {
            supported = false;
          }
        }
        return supported;
      },
      { starts, now: elapsedMs },
    );
  async function capture(step: number) {
    let controlled = await seek();
    let previous = 0;
    for (const phase of timeline!.filter((item) => item.step === step)) {
      signal.throwIfAborted();
      const advance = phase.atMs - previous;
      if (advance) {
        await page.clock.runFor(advance);
        elapsedMs += advance;
        previous = phase.atMs;
        controlled = (await seek()) && controlled;
      }
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      await assertSafeCapture(page);
      const observation = await observeMotion(page);
      const screenshot = await page.screenshot({
        type: "jpeg",
        quality: 65,
        animations: "allow",
        caret: "hide",
        mask: [
          page.locator(
            "[data-design-private]:visible,input[type=password]:visible",
          ),
        ],
      });
      frames.push({
        ...phase,
        ...observation,
        elapsedMs,
        controlled,
        screenshot: "data:image/jpeg;base64," + screenshot.toString("base64"),
      });
    }
  }
  await capture(0);
  const outcome = await runScenario(
    page,
    scenario,
    undefined,
    signal,
    ({ step }) => capture(step),
  );
  return {
    frames,
    failedStep: outcome.results.find((result) => !result.passed)?.step,
  };
}
