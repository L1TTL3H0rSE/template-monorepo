import assert from "node:assert/strict";
import { test } from "node:test";

import { chromium } from "playwright";

const server = process.env.OPENDESIGN_BROWSER_URL;
const project = process.env.DESIGN_APP ?? "web";

test(
  "Chromium: матрица и JSON сохраняют происхождение живой модели",
  { skip: !server },
  async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({
        permissions: ["clipboard-read", "clipboard-write"],
      });
      await page.goto(
        new URL("#frame=components%2Ftext-field%2Fdefault", server!).href,
      );
      await page.getByText("Параметры и код", { exact: true }).click();
      const example = page
        .frameLocator('iframe[title="Предпросмотр параметров: TextField"]')
        .locator("input.text-field__input");
      const panel = page.getByLabel("modelValue", { exact: true });
      async function checkShare(value: string) {
        assert.equal(await panel.inputValue(), value);
        await page
          .getByRole("button", { name: "Поделиться вариантом", exact: true })
          .click();
        await page
          .getByRole("button", { name: "Скопировать JSON", exact: true })
          .click();
        const saved = await page.evaluate(() => navigator.clipboard.readText());
        assert.equal(
          Object.hasOwn(JSON.parse(saved).values, "modelValue"),
          false,
        );
      }
      await example.fill("Только локальный ввод");
      await page.waitForFunction(() =>
        [...document.querySelectorAll("input")].some(
          (field) =>
            field.id.endsWith("-modelValue") &&
            field.value === "Только локальный ввод",
        ),
      );
      await page
        .getByRole("button", { name: "Редактировать JSON", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Применить JSON", exact: true })
        .click();
      await checkShare("Только локальный ввод");
      await page.getByText("Матрица вариантов", { exact: true }).click();
      const cell = page.locator(
        '.playground-matrix figure[data-variant="size: small"]',
      );
      const open = cell.getByRole("button", {
        name: "Открыть в Playground",
        exact: true,
      });
      await open.click();
      await checkShare("Только локальный ввод");
      await cell.scrollIntoViewIfNeeded();
      await cell
        .frameLocator("iframe")
        .locator("input.text-field__input")
        .fill("Только ввод ячейки");
      await open.click();
      await checkShare("Только ввод ячейки");
    } finally {
      await browser.close();
    }
  },
);

test(
  "Chromium: вариант с HTML открывает сравнение с его Vue-параметрами",
  { skip: !server },
  async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      if (project !== "web") {
        await page.route("**/prototypes/home/index.html", (route) =>
          route.fulfill({
            contentType: "text/html",
            body: "<main>Макет приложения</main>",
          }),
        );
      }
      await page.goto(
        new URL("#frame=components%2Fbutton%2Fprimary", server!).href,
      );
      await page.getByText("Параметры и код", { exact: true }).click();
      await page.locator('input[type="file"]').setInputFiles({
        name: "variant.json",
        mimeType: "application/json",
        buffer: Buffer.from(
          JSON.stringify({
            version: 1,
            project,
            revision: "dev",
            frame: "components/button/primary",
            values: {
              label: "Вариант для сравнения",
              title: "Только в песочнице",
            },
            slots: {},
            liveFields: ["title"],
            prototype: "prototypes/home/index.html",
          }),
        ),
      });
      const vue = page.locator('iframe[title$="Vue · параметры Playground"]');
      const html = page.locator('iframe[title$="HTML · черновик"]');
      const button = vue
        .contentFrame()
        .getByRole("button", { name: "Вариант для сравнения", exact: true });
      await button.waitFor();
      assert.equal(await button.getAttribute("title"), null);
      assert.match(
        (await html.getAttribute("src"))!,
        /prototypes\/home\/index\.html$/u,
      );
      await html.contentFrame().locator("main").waitFor();
      await page
        .frameLocator("#frame-preview")
        .getByRole("button", { name: "Действие", exact: true })
        .waitFor();
    } finally {
      await browser.close();
    }
  },
);

test(
  "Chromium: авторский фрейм разрешает менять только выбранный экземпляр",
  { skip: !server },
  async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(
        new URL("#frame=components%2Fbutton%2Flinks", server!).href,
      );
      await page.getByText("Параметры и код", { exact: true }).click();
      await page
        .getByText("Экземпляр авторского фрейма navigation", { exact: true })
        .waitFor();
      const preview = page.frameLocator(
        'iframe[title="Предпросмотр параметров: Button"]',
      );
      const primary = page.frameLocator("#frame-preview");
      // В новом проекте маршрут демонстрационного /characters может отсутствовать.
      const navigation = (label: string) =>
        project === "web"
          ? label
          : new RegExp("^" + label + "(?: \\(сценарий недоступен\\))?$", "u");
      const link = preview.getByRole("link", {
        name: navigation("Персонажи"),
        exact: true,
      });
      await link.waitFor();
      if (project === "web") {
        assert.ok(await link.getAttribute("href"));
      } else if (!(await link.getAttribute("href"))) {
        assert.equal(await link.getAttribute("aria-disabled"), "true");
      }
      await page.getByLabel("label", { exact: true }).fill("Мой переход");
      await preview
        .getByRole("link", { name: navigation("Мой переход"), exact: true })
        .waitFor();
      await page.getByLabel("Слот side", { exact: true }).fill("Метка");
      await preview
        .getByRole("link", {
          name: navigation("Мой переход Метка"),
          exact: true,
        })
        .waitFor();
      await preview
        .getByRole("link", { name: "Внешняя ссылка", exact: true })
        .waitFor();
      await primary
        .getByRole("link", { name: navigation("Персонажи"), exact: true })
        .waitFor();
    } finally {
      await browser.close();
    }
  },
);

test(
  "Chromium: Button использует зарегистрированную иконку и журналирует Promise",
  { skip: !server },
  async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({
        permissions: ["clipboard-read", "clipboard-write"],
      });
      await page.goto(
        new URL("#frame=components%2Fbutton%2Fprimary", server!).href,
      );
      await page.getByText("Параметры и код", { exact: true }).click();
      await page
        .getByLabel("icon", { exact: true })
        .selectOption({ label: "Поиск" });
      const action = page.getByLabel("onClick", { exact: true });
      await action.selectOption({ label: "Успех через 300 мс" });
      const button = page
        .frameLocator('iframe[title="Предпросмотр параметров: Button"]')
        .getByRole("button")
        .first();
      await button
        .locator('span[aria-hidden="true"]')
        .filter({ hasText: "⌕" })
        .waitFor();
      await button.evaluate((element: HTMLButtonElement) => {
        element.click();
        element.click();
      });
      await page.getByText(/^Журнал событий/u).click();
      const log = page.locator(".playground li");
      await log.filter({ hasText: "onClick · результат" }).waitFor();
      assert.equal(await log.count(), 2);
      await action.selectOption({ label: "Ошибка через 300 мс" });
      await button.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      await button.click();
      await log.filter({ hasText: "onClick · ошибка" }).waitFor();
      await button.waitFor();
      await page
        .getByRole("button", { name: "Скопировать Vue", exact: true })
        .click();
      const code = await page.evaluate(() => navigator.clipboard.readText());
      assert.match(code, /import \{ h \} from "vue"/u);
      assert.match(code, /:icon="mapped\d+"/u);
    } finally {
      await browser.close();
    }
  },
);

test(
  "Chromium: параметры Button в матрице и восстановление по ссылке",
  { skip: !server },
  async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({
        permissions: ["clipboard-read", "clipboard-write"],
      });
      await page.goto(server!);
      await page
        .getByRole("button", { name: "Компоненты", exact: true })
        .click();
      await page.getByText("Параметры и код", { exact: true }).click();
      await page
        .getByLabel("variant", { exact: true })
        .selectOption({ label: "outlined" });
      await page.getByLabel("label", { exact: true }).fill("Длинная подпись");
      await page.getByLabel("disabled", { exact: true }).check();
      await page.getByText("Матрица вариантов", { exact: true }).click();
      const matrix = page.locator(".playground-matrix");
      await matrix.getByLabel("Группы", { exact: true }).selectOption("");
      await matrix.getByLabel("Строки", { exact: true }).selectOption("color");
      await matrix
        .getByRole("status")
        .filter({ hasText: "Вариантов 18 из 18" })
        .waitFor();
      const cells = page
        .frameLocator('iframe[title="Матрица вариантов"]')
        .getByRole("button", { name: "Длинная подпись", exact: true });
      await cells.first().waitFor();
      assert.equal(await cells.count(), 12);
      assert.ok(
        await cells.evaluateAll((buttons) =>
          buttons.every(
            (button) =>
              (button as HTMLButtonElement).disabled &&
              button.getAttribute("variant") === "outlined",
          ),
        ),
      );
      await matrix
        .getByRole("button", { name: "Следующие варианты", exact: true })
        .click();
      await page.waitForFunction(
        () =>
          document
            .querySelector<HTMLIFrameElement>(
              'iframe[title="Матрица вариантов"]',
            )
            ?.contentDocument?.querySelectorAll("figure").length === 6,
      );
      assert.equal(await cells.count(), 6);

      await page
        .getByRole("button", { name: "Поделиться вариантом", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Скопировать ссылку", exact: true })
        .click();
      const shared = await browser.newPage();
      await shared.goto(
        await page.evaluate(() => navigator.clipboard.readText()),
      );
      const label = shared.getByLabel("label", { exact: true });
      await label.waitFor();
      assert.equal(await label.inputValue(), "Длинная подпись");
      await shared.getByText("Матрица вариантов", { exact: true }).click();
      await shared
        .getByRole("status")
        .filter({ hasText: "Вариантов 18 из 18" })
        .waitFor();
      assert.equal(
        await shared.getByLabel("Строки", { exact: true }).inputValue(),
        "color",
      );
    } finally {
      await browser.close();
    }
  },
);

test(
  "Chromium: панель, iframe, модели, код и сброс",
  { skip: !server },
  async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({
        permissions: ["clipboard-read", "clipboard-write"],
      });
      await page.goto(server!);
      await page
        .getByRole("button", { name: "Компоненты", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Текстовое поле", exact: true })
        .click();
      await page.getByText("Параметры и код", { exact: true }).click();
      const iframe = page.locator(
        'iframe[title="Предпросмотр параметров: TextField"]',
      );
      const preview = iframe.contentFrame().locator("input.text-field__input");
      const panel = page.getByLabel("modelValue", { exact: true });
      await preview.waitFor();
      const baseline = await preview.inputValue();
      const url = await iframe.getAttribute("src");
      await preview.fill("");
      await preview.pressSequentially("abcdefgh");
      await page.waitForFunction(() =>
        [...document.querySelectorAll("input")].some(
          (field) =>
            field.id.endsWith("-modelValue") && field.value === "abcdefgh",
        ),
      );
      assert.equal(await panel.inputValue(), "abcdefgh");
      assert.equal(await preview.inputValue(), "abcdefgh");
      assert.equal(await iframe.getAttribute("src"), url);
      assert.equal(
        await preview.evaluate((field) => field === document.activeElement),
        true,
      );

      await page
        .getByRole("button", { name: "Скопировать Vue", exact: true })
        .click();
      assert.match(
        await page.evaluate(() => navigator.clipboard.readText()),
        /ref\("abcdefgh"\)/,
      );
      await page
        .getByRole("button", { name: "Сбросить параметры", exact: true })
        .click();
      await preview.evaluate(
        (field, value) =>
          new Promise<void>((resolve, reject) => {
            const end = Date.now() + 3000;
            function check() {
              if ((field as HTMLInputElement).value === value) {
                resolve();
              } else if (Date.now() > end) {
                reject(new Error("Превью не вернулось к исходному значению."));
              } else {
                requestAnimationFrame(check);
              }
            }
            check();
          }),
        baseline,
      );

      await page.getByRole("button", { name: "Диалог", exact: true }).click();
      await page.getByText("Параметры и код", { exact: true }).click();
      const modal = page
        .frameLocator('iframe[title="Предпросмотр параметров: Modal"]')
        .getByRole("dialog");
      await modal.waitFor();
      await modal.press("Escape");
      await modal.waitFor({ state: "hidden" });
      await page.waitForFunction(() =>
        [...document.querySelectorAll("input")].some(
          (field) => field.id.endsWith("-open") && !field.checked,
        ),
      );
      await page
        .getByRole("button", { name: "Сбросить параметры", exact: true })
        .click();
      await modal.waitFor();
      await page.setViewportSize({ width: 1440, height: 2200 });
      await page.getByText("Матрица вариантов", { exact: true }).click();
      const grid = page.locator(".playground-matrix__grid");
      await grid.scrollIntoViewIfNeeded();
      const first = grid
        .locator('iframe[title="size: small"]')
        .contentFrame()
        .getByRole("dialog");
      const second = grid
        .locator('iframe[title="size: medium"]')
        .contentFrame()
        .getByRole("dialog");
      await first.waitFor();
      await second.waitFor();
      await first.press("Escape");
      await first.waitFor({ state: "hidden" });
      assert.equal(await second.isVisible(), true);
    } finally {
      await browser.close();
    }
  },
);
