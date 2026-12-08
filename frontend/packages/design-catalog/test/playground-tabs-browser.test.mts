import assert from "node:assert/strict";
import { test } from "node:test";

import { chromium } from "playwright";

const server = process.env.OPENDESIGN_BROWSER_URL;
const tabFixture = `
const Tabs = {
  props: ["items", "selected", "viewMode", "disabled"],
  emits: ["update:items", "update:selected"],
  render() {
    const select = (value) => this.$emit("update:selected", value);
    return h("section", { "data-mode": this.viewMode }, [
      h("div", { role: "tablist" }, this.items.map((item, index) => h("button", {
        role: "tab",
        disabled: this.disabled,
        "aria-selected": this.selected === item,
        onClick: () => select(item),
        onKeydown: (event) => {
          if (event.key === "ArrowRight") select(this.items[(index + 1) % this.items.length]);
        },
      }, item))),
      h("button", { disabled: this.disabled, onClick: () => {
        this.$emit("update:items", [...this.items, "Третья"]);
        select("Третья");
      } }, "Добавить вкладку"),
      h("button", { disabled: this.disabled, onClick: () => {
        const remaining = this.items.filter((item) => item !== this.selected);
        this.$emit("update:items", remaining);
        select(remaining[0]);
      } }, "Удалить вкладку"),
    ]);
  },
};
export const registry = { frames: new Map([["components/button/primary", {
  descriptor: { primitive: "Button", section: "components" }, component: Tabs, standard: true,
}]]) };
export const primitives = { "/components/Button.vue": () => Promise.resolve(Tabs) };
export const shell = undefined;
export const install = () => {};
`;

test(
  "Chromium: обезличенный Tabs обновляет items и selected одним действием",
  { skip: !server },
  async () => {
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext({
        permissions: ["clipboard-read", "clipboard-write"],
      });
      const page = await context.newPage();
      const frameSource = await (
        await page.request.get(new URL("Frame.vue", server!).href)
      ).text();
      const vue = frameSource.match(/from "([^"]+\/deps\/vue\.js[^"]*)"/u)?.[1];
      assert.ok(vue);
      await context.route(/virtual:design-project/u, (route) =>
        route.fulfill({
          contentType: "application/javascript",
          body: `import { h } from ${JSON.stringify(vue)};\n${tabFixture}`,
        }),
      );
      await context.route(
        "**/__design__/design-system/catalog.json",
        async (route) => {
          const response = await route.fetch();
          const catalog = await response.json();
          catalog.components = catalog.components.map(
            (component: { name: string }) =>
              component.name !== "Button"
                ? component
                : {
                    id: "button",
                    name: "Button",
                    slots: [],
                    props: [
                      { name: "items", type: "string[]" },
                      {
                        name: "selected",
                        control: { kind: "string", options: [] },
                      },
                      {
                        name: "viewMode",
                        control: { kind: "enum", options: ["basic", "card"] },
                      },
                      {
                        name: "disabled",
                        control: { kind: "boolean", options: [] },
                      },
                    ],
                    events: [
                      { name: "update:items" },
                      { name: "update:selected" },
                    ],
                    example: {
                      props: {
                        items: ["Первая", "Вторая"],
                        selected: "Первая",
                        viewMode: "basic",
                      },
                    },
                  },
          );
          await route.fulfill({ response, json: catalog });
        },
      );
      await page.goto(server!);
      await page
        .getByRole("button", { name: "Компоненты", exact: true })
        .click();
      await page.getByText("Параметры и код", { exact: true }).click();
      const preview = page.frameLocator(
        'iframe[title="Предпросмотр параметров: Button"]',
      );
      const main = page.frameLocator("#frame-preview");
      const first = preview.getByRole("tab", { name: "Первая" });
      const selected = page.getByLabel("selected", { exact: true });
      const items = page.getByLabel("items", { exact: true });
      await first.press("ArrowRight");
      await preview
        .getByRole("tab", { name: "Вторая", selected: true })
        .waitFor();
      await preview.getByRole("button", { name: "Добавить вкладку" }).click();
      await page.waitForFunction(() =>
        [...document.querySelectorAll("input")].some(
          (field) => field.id.endsWith("-selected") && field.value === "Третья",
        ),
      );
      assert.deepEqual(JSON.parse(await items.inputValue()), [
        "Первая",
        "Вторая",
        "Третья",
      ]);
      assert.equal(await main.getByRole("tab").count(), 2);
      await preview
        .getByRole("tab", { name: "Третья", selected: true })
        .waitFor();
      await page
        .getByRole("button", { name: "Скопировать Vue", exact: true })
        .click();
      const code = await page.evaluate(() => navigator.clipboard.readText());
      assert.match(code, /v-model:items=/);
      assert.match(code, /v-model:selected=/);
      assert.match(code, /ref\(\["Первая","Вторая","Третья"\]\)/);
      await page
        .getByRole("button", { name: "Поделиться вариантом", exact: true })
        .click();
      await page
        .getByRole("checkbox", {
          name: "Включить демонстрационные изменения из превью",
        })
        .check();
      await page
        .getByRole("button", { name: "Скопировать ссылку", exact: true })
        .click();
      const url = await page.evaluate(() => navigator.clipboard.readText());
      const restored = await context.newPage();
      await restored.goto(url);
      await restored
        .frameLocator('iframe[title="Предпросмотр параметров: Button"]')
        .getByRole("tab", { name: "Третья", selected: true })
        .waitFor();
      assert.equal(
        await restored.getByLabel("selected", { exact: true }).inputValue(),
        "Третья",
      );
      await restored.close();
      await preview.getByRole("button", { name: "Удалить вкладку" }).click();
      await preview
        .getByRole("tab", { name: "Третья" })
        .waitFor({ state: "detached" });
      await page
        .getByLabel("viewMode", { exact: true })
        .selectOption({ label: "card" });
      await preview.locator('[data-mode="card"]').waitFor();
      await page.getByLabel("disabled", { exact: true }).check();
      await preview.locator('button[role="tab"]:disabled').first().waitFor();
      await page
        .getByRole("button", { name: "Сбросить параметры", exact: true })
        .click();
      await preview.locator('[data-mode="basic"]').waitFor();
      assert.equal(await selected.inputValue(), "Первая");
      assert.deepEqual(JSON.parse(await items.inputValue()), [
        "Первая",
        "Вторая",
      ]);
    } finally {
      await browser.close();
    }
  },
);
