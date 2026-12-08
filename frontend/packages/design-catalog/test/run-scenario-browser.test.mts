import assert from "node:assert/strict";
import test from "node:test";

import { chromium } from "playwright";

import { runScenario } from "../src/runScenario.mts";
import type { DesignScenario } from "../src/scenarios.ts";

test("Наблюдения из iframe сохраняют первый разошедшийся шаг без данных DOM", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent("<iframe></iframe>");
  const frame = page.frameLocator("iframe");
  await frame.locator("body").evaluate((body) => {
    body.innerHTML = `
      <button data-design-element="open">Открыть</button>
      <div role="dialog" aria-label="Подтверждение" hidden>
        <button data-design-element="close">Закрыть</button>
      </div>
      <input data-design-element="sample" value="Секретное значение из DOM">
      <button data-design-element="next">Следующее действие</button>
    `;
    const dialog = body.querySelector<HTMLElement>('[role="dialog"]')!;
    const opener = body.querySelector<HTMLElement>(
      '[data-design-element="open"]',
    )!;
    const close = body.querySelector<HTMLElement>(
      '[data-design-element="close"]',
    )!;
    opener.addEventListener("click", () => {
      dialog.hidden = false;
      close.focus();
    });
    close.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        dialog.hidden = true;
      }
    });
  });
  const scenario: DesignScenario = {
    id: "return-focus",
    title: "Закрытие по Escape",
    steps: [
      { action: "click", element: "open" },
      { action: "press", element: "close", value: "Escape" },
      { action: "focused", element: "open" },
      { action: "click", element: "next" },
    ],
  };
  const result = await runScenario(frame, scenario);
  assert.equal(result.passed, false);
  assert.equal(result.results.length, 3);
  assert.deepEqual(result.results[0]?.actual?.dialogs, { before: 0, after: 1 });
  assert.deepEqual(result.results[0]?.actual?.focus?.after, {
    tag: "button",
    element: "close",
  });
  assert.deepEqual(result.results[1]?.actual?.events, [
    { type: "keydown", count: 1 },
  ]);
  assert.deepEqual(result.results[1]?.actual?.dialogs, { before: 1, after: 0 });
  assert.equal(result.results[2]?.actual?.matchesExpected, false);
  assert.equal(result.results[2]?.actual?.target, "visible");
  assert.deepEqual(result.results[2]?.actual?.focus?.after, { tag: "body" });
  assert.equal(
    await frame
      .locator("body")
      .evaluate((node) =>
        Object.keys(node.ownerDocument).some((key) =>
          key.startsWith("__opendesign_"),
        ),
      ),
    false,
  );

  const privateValue = await runScenario(frame, {
    ...scenario,
    steps: [
      { action: "value", element: "sample", value: "Ожидаемая фикстура" },
    ],
  });
  assert.equal(privateValue.results[0]?.actual?.matchesExpected, false);
  assert.doesNotMatch(
    JSON.stringify(privateValue),
    /Секретное значение из DOM|<input/u,
  );
});
