import assert from "node:assert/strict";
import test from "node:test";

import { chromium } from "playwright";

import { assertSafeCapture } from "../src/capture.mts";
import { clientJson, htmlPreview } from "../src/cli/mcp-privacy.mts";

test("закрытые поля страницы и вложенного кадра не попадают в MCP и захват", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const fallback = '<main><input name="search"></main>';
  assert.equal(htmlPreview(fallback).html, fallback);
  await page.setContent(fallback);
  await assertSafeCapture(page);
  for (const field of [
    "<section data-design-private>hidden-marker</section>",
    '<input type="password" value="hidden-marker">',
    '<textarea name="api_key">hidden-marker</textarea>',
    '<input autocomplete="one-time-code" value="hidden-marker">',
    '<input type="email" value="hidden-marker">',
  ]) {
    const data = htmlPreview("<template>" + field + "</template>");
    assert.ok(data.unavailable);
    assert.doesNotMatch(JSON.stringify(data), /hidden-marker/u);
    await page.setContent("<iframe></iframe>");
    await page.frames()[1]!.setContent(field);
    await assert.rejects(assertSafeCapture(page), /чувствительные поля/u);
  }
  const result = clientJson({
    scenario: {
      steps: [
        { action: "fill", value: "hidden-marker" },
        { action: "press", value: "Escape" },
      ],
    },
  });
  assert.doesNotMatch(result, /hidden-marker/u);
  assert.match(result, /Escape/u);
});
