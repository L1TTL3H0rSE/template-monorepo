import assert from "node:assert/strict";
import test from "node:test";

import { chromium } from "playwright";

import { requestDesignAudit } from "../src/auditRequest.ts";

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
    // В другом приложении нет экрана персонажей. Та же проверка доступна на общей паре.
    const isDemo = (process.env.DESIGN_APP ?? "web") === "web";
    await visit(
      isDemo ? "screens/characters/list" : "components/button/primary",
      "&compare=1&device=1365x900",
    );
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
    const reference = lab.locator("iframe").nth(1).contentFrame();
    if (isDemo) {
      await reference.getByRole("heading", { name: "Персонажи" }).waitFor();
    } else {
      await reference
        .getByRole("button", { name: "Действие" })
        .evaluate((element) =>
          element.setAttribute("data-design-element", "button"),
        );
    }
    const marker = lab.getByPlaceholder("data-design-element").last();
    await marker.fill("unknown");
    await marker.press("Tab");
    await lab.getByRole("alert").waitFor();
    await marker.fill(isDemo ? "create-character" : "button");
    await marker.press("Tab");
    await lab.getByRole("alert").waitFor({ state: "detached" });
    await lab.getByLabel("Наложение").check();
    await lab.getByLabel("Прозрачность правой стороны").waitFor();
    const coverage = page.getByRole("button", {
      name: "Покрытие",
      exact: true,
    });
    await coverage.click();
    await page
      .getByLabel("Поиск по покрытию")
      .fill(isDemo ? "Персонажи" : "Кнопка");
    await page.keyboard.press("Escape");
    assert.ok(await coverage.evaluate((el) => el === document.activeElement));
    if (isDemo) {
      await visit("screens/characters/list", "&compare=1&device=mobile");
      for (const side of ["html", "vue"] as const) {
        await page.getByLabel("Сторона сценария").selectOption(side);
        await page
          .getByRole("button", { name: /Запустить · Открыть создание/u })
          .click();
        await page
          .getByText("Сценарий пройден · create-cancel", { exact: true })
          .waitFor({ timeout: 30000 });
        await page
          .getByText(side.toUpperCase() + " · screens/characters/list", {
            exact: false,
          })
          .first()
          .waitFor();
        const { scenarioResult, checkpoint } = await requestDesignAudit(url!, {
          id: "screens/character-profile/view",
          scenario: "rename-corrected",
          device: "desktop",
          side,
        });
        assert.equal(checkpoint, undefined);
        assert.equal(scenarioResult?.kind, "assertion");
        assert.equal(
          scenarioResult.passed,
          true,
          JSON.stringify(scenarioResult.results.at(-1)),
        );
        assert.equal(scenarioResult.results.length, 10);
        assert.equal(
          scenarioResult.results.at(-1)?.actual?.focus?.after.tag,
          "button",
        );
      }
    }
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
