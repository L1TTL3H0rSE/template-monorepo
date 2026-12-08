import assert from "node:assert/strict";
import test from "node:test";

import { chromium } from "playwright";

const url = process.env.OPENDESIGN_BROWSER_URL;
test(
  "Витрина: размеры, выбор области, клавиатура и воспроизведение сценариев",
  { skip: !url },
  async (t) => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({
      viewport: { width: 1365, height: 900 },
    });
    page.setDefaultTimeout(12000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const visit = async (frame: string, params = "") => {
      await page.goto(url + "#frame=" + frame + params);
      await page.getByText("Витрина интерфейсов", { exact: true }).waitFor();
    };
    await visit("screens/characters/list", "&compare=1&device=1365x900");
    const pair = page.locator(".preview__comparison iframe");
    await pair.nth(1).waitFor();
    assert.deepEqual(
      await pair.evaluateAll((nodes) =>
        nodes.map((el) => [
          (el as HTMLIFrameElement).contentWindow?.innerWidth,
          (el as HTMLIFrameElement).contentWindow?.innerHeight,
        ]),
      ),
      [
        [1365, 900],
        [1365, 900],
      ],
    );
    const size = page.getByLabel("Размер проекта", { exact: true });
    const projectSize = await size
      .locator('option[value^="bp-"]')
      .first()
      .getAttribute("value");
    assert.ok(projectSize);
    await size.selectOption(projectSize);
    const width = page.getByLabel("Ширина окна", { exact: true });
    const initial = Number(await width.inputValue());
    await page.getByRole("button", { name: /^На границе ·/u }).click();
    assert.equal(Number(await width.inputValue()), initial - 1);
    await page.getByRole("button", { name: /^До ·/u }).click();
    assert.equal(Number(await width.inputValue()), initial - 2);
    await page.getByLabel("Поменять ширину и высоту").click();
    await page.reload();
    assert.equal(
      Number(
        await page.getByLabel("Высота окна", { exact: true }).inputValue(),
      ),
      initial - 2,
    );
    await page
      .getByText("Сравнить варианты и размеры", { exact: true })
      .click();
    const lab = page.locator(".comparison-lab");
    await lab
      .locator("iframe")
      .nth(1)
      .contentFrame()
      .getByRole("heading", { name: "Персонажи" })
      .waitFor();
    const marker = lab.getByPlaceholder("data-design-element").last();
    await marker.fill("unknown");
    await marker.press("Tab");
    await lab.getByRole("alert").waitFor();
    await marker.fill("create-character");
    await marker.press("Tab");
    await lab.getByRole("alert").waitFor({ state: "detached" });
    await lab.getByLabel("Наложение").check();
    await lab.getByLabel("Прозрачность правой стороны").waitFor();
    const coverage = page.getByRole("button", {
      name: "Покрытие",
      exact: true,
    });
    await coverage.click();
    await page.getByLabel("Поиск по покрытию").fill("Персонажи");
    await page.keyboard.press("Escape");
    assert.ok(await coverage.evaluate((el) => el === document.activeElement));
    for (const [state, scenario] of [
      ["default", "escape"],
      ["table", "cancel-delete"],
    ] as const) {
      await visit("components/modal/" + state);
      await page.getByRole("button", { name: /^Запустить ·/u }).click();
      await page
        .getByText("Сценарий пройден · " + scenario, { exact: true })
        .waitFor({ timeout: 30000 });
    }
    assert.deepEqual(errors, []);
  },
);
