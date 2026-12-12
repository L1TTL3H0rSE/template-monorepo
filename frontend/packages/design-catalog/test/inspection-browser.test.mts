import assert from "node:assert/strict";
import test from "node:test";

import { chromium } from "playwright";

import { requestDesignAudit } from "../src/auditRequest.ts";
import { requestLiveInspection } from "../src/liveClient.ts";

const url = process.env.OPENDESIGN_BROWSER_URL;
test(
  "Инспектор измеряет обе стороны, код читает один открытый фрейм и отзывается при замене",
  { skip: !url },
  async (t) => {
    const app = (
      await (await fetch(new URL("__design_project.json", url))).json()
    ).id;
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({
      viewport: { width: 1440, height: 1000 },
    });
    const frame = "components/button/primary";
    await page.goto(url + "#frame=" + frame + "&compare=1&device=mobile");
    const inspector = page.locator(".inspector");
    const vue = page.frameLocator('iframe[data-feedback-side="vue"]');
    const html = page.frameLocator('iframe[data-feedback-side="html"]');
    await inspector.locator(":scope > summary").click();
    for (const [view, amount] of [
      [html, 7],
      [vue, 13],
    ] as const) {
      await view
        .getByRole("button")
        .first()
        .evaluate((node, px) => {
          node.setAttribute("data-design-element", "submit");
          node.setAttribute(
            "style",
            [
              "--fixture-padding: " + px + "px",
              "padding: var(--fixture-padding)",
              "column-gap: " + px + "px",
              "font-size: " + (px + 8) + "px",
              "width: 36px",
              "overflow: hidden",
            ].join(";"),
          );
        }, amount);
    }
    await inspector.getByRole("button", { name: "Выбрать в Vue" }).click();
    await vue.getByRole("button").first().click();
    const row = (title: string) =>
      inspector.getByRole("row").filter({ hasText: title });
    assert.deepEqual(
      await row("Внутренний отступ").locator("td").allInnerTexts(),
      ["7 · 7 · 7 · 7", "13 · 13 · 13 · 13"],
    );
    assert.equal(
      await row("Интервал строк").getAttribute("data-different"),
      "true",
    );
    assert.equal(await row("Кегль").getAttribute("data-different"), "true");
    await vue
      .getByRole("button")
      .first()
      .evaluate((node) => {
        (node as HTMLElement).style.setProperty("--fixture-padding", "17px");
        const doc = node.ownerDocument;
        const dialog = doc.createElement("dialog");
        dialog.innerHTML =
          '<input data-design-element="note"><input type="password" value="never-public">';
        doc.body.append(dialog);
        dialog.showModal();
      });
    await row("Внутренний отступ").getByText("17 · 17 · 17 · 17").waitFor();
    await inspector.getByText("Доступ агента к открытому фрейму").click();
    const grant = async () => {
      await inspector.getByText("Разрешить один запрос").click();
      const code = await inspector
        .locator(".inspector__actions code")
        .innerText();
      assert.match(code, /^[a-f0-9]{32}$/u);
      return code;
    };
    const read = (code: string) =>
      requestLiveInspection(url!, app, code, AbortSignal.timeout(10_000));
    const first = await grant();
    const input = vue.locator('[data-design-element="note"]');
    await input.fill("Текст не должен попасть в отчёт");
    const report = await read(first);
    assert.equal(report.mode, "live");
    assert.equal(report.screenshot, "withheld");
    assert.equal(report.frame, frame);
    assert.equal(report.side, "vue");
    assert.equal(report.dialogs, 1);
    assert.equal(report.focus?.edited, true);
    assert.equal(report.selected?.metrics.paddingTop, 17);
    assert.ok(report.selected!.metrics.overflowX! > 0);
    assert.doesNotMatch(
      JSON.stringify(report),
      /Текст|never-public|password|<input/u,
    );
    await assert.rejects(read(first));
    const isolated = await requestDesignAudit(url!, {
      id: frame,
      side: "vue",
      device: "mobile",
    });
    assert.equal(isolated.mode, "isolated");
    assert.equal(await input.inputValue(), "Текст не должен попасть в отчёт");

    const second = await grant();
    await inspector.getByText("Отозвать доступ").click();
    await assert.rejects(read(second));
    const third = await grant();
    await vue
      .locator("body")
      .evaluate((body) => body.ownerDocument.location.reload());
    await inspector
      .locator(".inspector__actions code")
      .waitFor({ state: "detached" });
    await assert.rejects(read(third));
    await vue.getByRole("button").first().waitFor();
    const replacement = await read(await grant());
    assert.notEqual(replacement.mount, report.mount);
    assert.equal(replacement.dialogs, 0);
  },
);
