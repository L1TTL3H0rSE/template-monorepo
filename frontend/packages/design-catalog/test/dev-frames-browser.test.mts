import assert from "node:assert/strict";
import { createServer as createHttpServer } from "node:http";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import test from "node:test";

import { chromium } from "playwright";
import { createServer } from "vite";

import { elementFixture } from "./element-fixture.mts";
import { fetchAppContract } from "../src/appContractRequest.ts";
import { catalogStates, stableStateId } from "../src/catalog/states.ts";
import { projectVite } from "../src/project-vite.mts";

test("После смены транзитивного импорта и манифеста каталог, iframe и API видят одно поколение", async (t) => {
  const { root, write } = elementFixture(t);
  const app = "applications/shop/";
  write(app + "package.json", '{"name":"@fixture/shop","type":"module"}');
  const require = createRequire(import.meta.url);
  const vue = dirname(require.resolve("vue/package.json"));
  write(
    app + "tsconfig.json",
    JSON.stringify({
      compilerOptions: { moduleResolution: "Bundler", paths: { vue: [vue] } },
      include: ["screens/*.vue"],
    }),
  );
  write("packages/ui/src/assets/scss/_api.scss", "");
  write("packages/ui/src/assets/scss/global.scss", "");
  write("packages/ui/scripts/prepare-design-system.mts", "");
  write(
    "packages/ui/src/plugin.ts",
    "export const componentsPlugin={install(){}}",
  );
  write(
    "opendesign/design-system/catalog.json",
    '{"components":[],"tokens":{}}',
  );
  write(
    app + "screens/Orders.vue",
    '<script setup lang="ts">defineProps<{label:string}>()</script><template><p>{{ label }}</p><input aria-label="Поиск"></template>',
  );
  const draft = "prototypes/results/index.html";
  const editDraft = (title: string) =>
    write(app + "opendesign/" + draft, "<h1>" + title + "</h1>");
  editDraft("Черновик");
  const child = "prototypes/orders/child.html";
  write(app + "opendesign/" + child, "<p>Заявка открыта</p>");
  write(
    app + "opendesign/prototypes/orders/index.html",
    '<button>Создать</button><iframe title="Уведомление" src="./child.html"></iframe>',
  );
  write(
    app + "design/frames/Orders.frames.ts",
    `import {label, state} from "../../copy.ts";
    export default { group: "screens/orders", source: "../../screens/Orders.vue", section: "screens",
      title: "Заказы", order: 0, description:"", states: { [state]: {title:label,props:{label}} },
      artifactTargets: { [state]: [{id:"orders",label:"Заказы",entry:"prototypes/orders/index.html", resources:["prototypes/orders/child.html"]}] } }`,
  );
  write(app + "copy.ts", 'export {label,state} from "./content.ts"');
  const update = (state: string, label: string) =>
    write(
      app + "content.ts",
      `export const label=${JSON.stringify(label)};export const state=${JSON.stringify(state)};`,
    );
  update("list", "Первая версия");
  const config = projectVite(root, "shop");
  const listener = createHttpServer();
  const base = "/__opendesign/";
  const server = await createServer({
    ...config,
    configFile: false,
    base,
    logLevel: "error",
    resolve: {
      ...config.resolve,
      alias: [
        ...(Array.isArray(config.resolve?.alias) ? config.resolve.alias : []),
        {
          find: "vue",
          replacement: require.resolve("vue/dist/vue.runtime.esm-bundler.js"),
        },
      ],
    },
    server: {
      host: "127.0.0.1",
      middlewareMode: true,
      ws: { server: listener },
      fs: { allow: [root, resolve(import.meta.dirname, "../../..")] },
    },
  });
  const browser = await chromium.launch();
  try {
    listener.on("request", (req, res) => server.middlewares(req, res));
    await new Promise<void>((ready) => listener.listen(0, "127.0.0.1", ready));
    const address = listener.address();
    assert.ok(address && typeof address !== "string");
    const url = "http://127.0.0.1:" + address.port + base;
    const page = await browser.newPage();
    const preview = page.frameLocator('iframe[data-feedback-side="vue"]');
    const open = async (state: string) => {
      await page.goto(url + "#frame=screens/orders/" + state + "&compare=1");
    };
    const published = async () => {
      const { catalog } = await server.ssrLoadModule("virtual:design-metadata");
      const state = catalogStates(catalog.sections).find(
        (item) => stableStateId(item) === "screens/orders/summary",
      );
      assert.ok(state);
      return state.item.published?.[state.values.join("/")];
    };
    await open("list");
    await preview.getByText("Первая версия").waitFor();
    const html = page.frameLocator('iframe[data-feedback-side="html"]');
    const button = html.getByRole("button", { name: "Создать" });
    await button.waitFor({ timeout: 10000 });
    const original = await button.evaluate(() => performance.timeOrigin);
    const filter = preview.getByRole("textbox", { name: "Поиск" });
    await filter.fill("Сохранить");
    await page
      .getByText("Сравнить варианты и размеры", { exact: true })
      .click();
    const lab = page.frameLocator('iframe[title="Слева · HTML"]');
    await lab
      .getByRole("button", { name: "Создать" })
      .waitFor({ timeout: 10000 });
    const note = page.getByRole("textbox", { name: "Исключение слева" });
    const studio = await browser.newPage();
    await studio.goto(url + "#frame=" + draft);
    const live = studio.frameLocator('iframe[data-feedback-side="html"]');
    await live.getByText("Черновик").waitFor({ timeout: 10000 });
    const start = await studio.evaluate(() => performance.timeOrigin);
    editDraft("Результаты");
    await live.getByText("Результаты").waitFor({ timeout: 10000 });
    assert.equal(await studio.evaluate(() => performance.timeOrigin), start);
    assert.equal(await button.evaluate(() => performance.timeOrigin), original);
    const nested = html.frameLocator('iframe[title="Уведомление"]');
    await nested.getByText("Заявка открыта").waitFor({ timeout: 10000 });
    await note.fill("Проверить отступ");
    write(app + "opendesign/" + child, "<p>Заявка закрыта</p>");
    await nested.getByText("Заявка закрыта").waitFor({ timeout: 10000 });
    write(
      app + "opendesign/prototypes/orders/index.html",
      "<p>Новый макет</p>",
    );
    await html.getByText("Новый макет").waitFor({ timeout: 10000 });
    await lab.getByText("Новый макет").waitFor({ timeout: 10000 });
    // Принятие из консоли меняет статус, но не перезагружает страницу.
    const caption = page.locator(".preview__caption");
    await caption.getByText("Ожидает принятия").waitFor({ timeout: 10000 });
    write(
      app + "design/accepted.json",
      JSON.stringify([
        {
          revision: "a".repeat(64),
          owner: "Дизайн",
          reason: "Согласовано",
          date: "2026-12-25",
          scope: [
            {
              frames: ["screens/orders/list"],
              devices: ["1280x800", "390x844"],
            },
          ],
        },
      ]),
    );
    await caption.getByText("Макет принят").waitFor({ timeout: 10000 });
    assert.equal(await note.inputValue(), "Проверить отступ");
    assert.equal(await filter.inputValue(), "Сохранить");
    editDraft("Финальная версия");
    await live.getByText("Финальная версия").waitFor({ timeout: 10000 });
    assert.equal(await studio.evaluate(() => performance.timeOrigin), start);
    await studio.close();
    assert.equal(
      (await fetchAppContract(url, "screens/orders/list"))?.props[0]?.name,
      "label",
    );
    update("list", "Вторая версия");
    await preview.getByText("Вторая версия").waitFor();
    update("summary", "Итого");
    await page
      .getByRole("heading", { name: "Фрейм не найден или устарел" })
      .waitFor();
    await open("summary");
    await preview.getByText("Итого").waitFor();
    assert.equal(await fetchAppContract(url, "screens/orders/list"), undefined);
    assert.ok(await fetchAppContract(url, "screens/orders/summary"));
    assert.equal(await published(), false);
    const before = await page.evaluate(() => performance.timeOrigin);
    write(
      app + "opendesign/publish.json",
      '{"catalog":[],"frames":["screens/orders/summary"],"artifacts":{}}',
    );
    await page.waitForFunction(
      (initial) => performance.timeOrigin !== initial,
      before,
    );
    await preview.getByText("Итого").waitFor();
    assert.equal(await published(), true);
  } finally {
    await browser.close();
    await server.close();
    listener.closeAllConnections();
    listener.close();
  }
});
