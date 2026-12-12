import assert from "node:assert/strict";
import test from "node:test";

import { chromium } from "playwright";

import { requestDesignTimeline } from "../src/auditRequest.ts";
import { checkScenarios, type DesignScenario } from "../src/scenarios.ts";
import { captureTimeline, type TimelineResult } from "../src/timeline.mts";

test("Управляемые JS-таймер и CSS-анимация дают одинаковые промежуточные кадры", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const scenario: DesignScenario = {
    id: "expand",
    title: "Раскрыть",
    htmlReplay: true,
    steps: [
      { action: "click", element: "expand" },
      { action: "text", element: "expand", value: "Готово" },
    ],
    timeline: [
      { step: 0, atMs: 0, title: "Начало" },
      { step: 1, atMs: 100, title: "В работе" },
      { step: 1, atMs: 250, title: "Ответ" },
      { step: 2, atMs: 0, title: "Готово" },
    ],
  };
  assert.throws(() =>
    checkScenarios([
      { ...scenario, timeline: [...scenario.timeline!].reverse() },
    ]),
  );
  const run = async () => {
    const page = await browser.newPage();
    await page.clock.setFixedTime(new Date("2026-01-01T00:00:00Z"));
    await page.setContent(`<!doctype html>
      <style>
        div { height: 10px }
        div.open { animation: expand 250ms linear both }
        @keyframes expand { from { height: 10px } to { height: 110px } }
      </style>
      <button data-design-element="expand">Раскрыть</button><div></div>
      <script>
        const button = document.querySelector("button");
        button.onclick = () => {
          button.setAttribute("aria-busy","true");
          document.querySelector("div").classList.add("open");
          setTimeout(() => {
            button.removeAttribute("aria-busy");
            button.textContent = "Готово";
          }, 250);
        };
      </script>
    `);
    const { frames, failedStep } = await captureTimeline(
      page,
      scenario,
      AbortSignal.timeout(10_000),
    );
    await page.close();
    assert.equal(failedStep, undefined);
    return frames.map(({ step, elapsedMs, height, busy, controlled }) => [
      step,
      elapsedMs,
      height - frames[0]!.height,
      busy,
      controlled,
    ]);
  };
  const first = await run();
  assert.deepEqual(first, [
    [0, 0, 0, 0, true],
    [1, 100, 40, 1, true],
    [1, 250, 100, 0, true],
    [2, 250, 100, 0, true],
  ]);
  assert.deepEqual(await run(), first);
});

const url = process.env.OPENDESIGN_BROWSER_URL;
test(
  "Витрина сопоставляет pending, отказ, повтор и фокус в обеих реализациях",
  { skip: !url },
  async (t) => {
    const app = (
      await (await fetch(new URL("__design_project.json", url))).json()
    ).id;
    const selection = {
      id: "screens/character-profile/view",
      scenario: "rename-corrected",
      device: "mobile",
    };
    if (app !== "web") {
      await assert.rejects(
        requestDesignTimeline(url!, selection),
        /контрольными фазами/u,
      );
      return;
    }
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
    });
    await page.goto(
      url + "#frame=" + selection.id + "&compare=1&device=mobile",
    );
    const response = page.waitForResponse(
      (response) =>
        response.url().includes("__design_audit__") &&
        response.url().includes("timeline=1"),
      { timeout: 45_000 },
    );
    await page
      .getByRole("button", { name: "Сравнить переход HTML и Vue" })
      .click();
    const first: TimelineResult = await (await response).json();
    assert.equal(first.mode, "timeline");
    const panel = page.getByRole("region", { name: "Сравнение перехода" });
    await panel.getByRole("button", { name: /Имя занято/ }).click();
    assert.equal(await panel.locator("figure img").count(), 2);
    const tops = await panel
      .locator("figure img")
      .evaluateAll((images) =>
        images.map((image) => image.getBoundingClientRect().top),
      );
    assert.equal(tops[0], tops[1]);
    assert.equal(await panel.getByText(/Оповещения 1/).count(), 2);
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    const result = await requestDesignTimeline(url!, selection);
    for (const run of [
      first.sides.html,
      first.sides.vue,
      result.sides.html,
      result.sides.vue,
    ]) {
      assert.equal(run.failedStep, undefined);
      assert.deepEqual(
        run.frames.map(({ step, atMs, busy, alerts, focus }) => [
          step,
          atMs,
          busy,
          alerts,
          focus,
        ]),
        [
          [0, 0, 0, 0, "body"],
          [2, 0, 0, 0, "input"],
          [4, 100, 1, 0, "body"],
          [4, 250, 0, 1, "input"],
          [7, 0, 0, 0, "input"],
          [8, 100, 1, 0, "body"],
          [8, 250, 0, 0, "button"],
          [10, 0, 0, 0, "button"],
        ],
      );
    }
    await panel.getByRole("button", { name: "Закрыть переход" }).click();
    await panel.waitFor({ state: "detached" });
  },
);
