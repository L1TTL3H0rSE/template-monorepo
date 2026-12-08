import assert from "node:assert/strict";
import { test } from "node:test";

import { chromium } from "playwright";

const server = process.env.OPENDESIGN_BROWSER_URL;

test(
  "Chromium: параметры пары восстанавливаются, устаревшие области не подменяются окном",
  { skip: !server },
  async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({
        permissions: ["clipboard-read", "clipboard-write"],
      });
      const base = new URL(server!);
      const frameSource = await (
        await page.request.get(new URL("Frame.vue", base).href)
      ).text();
      const vue = frameSource.match(/from "([^"]+\/deps\/vue\.js[^"]*)"/u)?.[1];
      const registry = await (
        await page.request.get(
          new URL("@id/__x00__virtual:design-project", base).href,
        )
      ).text();
      const lab = registry.match(/from "([^"]+\/src)\/registry\.ts"/u)?.[1];
      assert.ok(vue && lab);
      const isolated = new URL("__comparison-isolated.html", base);
      isolated.hostname =
        base.hostname === "localhost" ? "127.0.0.1" : "localhost";
      await page.route("**/__comparison-doc.html*", (route) =>
        route.fulfill({
          contentType: "text/html",
          body: '<!doctype html><meta charset="utf-8"><main style="width: 360px;height: 1700px;padding-top: 250px"><div style="width: 300px;height: 90px;background: red" data-design-element="card">Область</div></main>',
        }),
      );
      await page.route(isolated.href, (route) =>
        route.fulfill({
          contentType: "text/html",
          body: "<!doctype html><main>Изолированный HTML</main>",
        }),
      );
      await page.route("**/__comparison-figma.png", (route) =>
        route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="180"><rect width="360" height="180" fill="blue"/></svg>',
        }),
      );
      await page.route("**/__comparison-test.html", (route) =>
        route.fulfill({
          contentType: "text/html",
          body: `<!doctype html><meta charset="utf-8"><div id="lab"></div><script type="module">
        import { createApp, h, reactive } from ${JSON.stringify(vue)};
        import ComparisonLab from ${JSON.stringify(lab + "/catalog/ComparisonLab.vue")};
        const caseData = reactive({
          memoryKey: "web:sample:fixture-a:rev1",
          sources: [
            {id:"vue",label:"Vue sample",src:"./__comparison-doc.html?source=vue"},
            {id:"html",label:"HTML sample",src:"./__comparison-doc.html?source=html"},
            {id:"figma",label:"Figma sample",src:"./__comparison-figma.png",figma:{file:"Example",node:"12:34",revision:"v1",variant:"Basic",width:360,snapshot:"references/example.png",exception:"Принятое исключение"}},
            {id:"isolated",label:"HTML isolated",src:${JSON.stringify(isolated.href)}},
          ],
        });
        window.comparisonCase = caseData;
        createApp({render:()=>h(ComparisonLab,{...caseData,experiment:true,viewport:{width:720,height:540},viewports:{compact:600,options:[
          {id:"small",label:"Малый",width:390,height:660},{id:"large",label:"Большой",width:840,height:720}
        ]}})}).mount("#lab");
      </script>`,
        }),
      );
      await page.goto(new URL("__comparison-test.html", base).href);
      const left = page.getByLabel("Источник слева", { exact: true });
      const right = page.getByLabel("Источник справа", { exact: true });
      const rightFrame = page.locator('iframe[title="Справа · HTML sample"]');
      await left.selectOption("figma");
      await right.selectOption("html");
      await page.getByRole("img", { name: "Figma sample" }).waitFor();
      await rightFrame
        .contentFrame()
        .locator("[data-design-element]")
        .waitFor();
      await page
        .getByRole("textbox", { name: "Исключение слева" })
        .fill("Локальная заметка");
      await page
        .getByRole("textbox", { name: "Исключение слева" })
        .press("Tab");
      await left.selectOption("vue");
      await left.selectOption("figma");
      assert.equal(
        await page
          .getByRole("textbox", { name: "Исключение слева" })
          .inputValue(),
        "Локальная заметка",
      );
      await page
        .getByLabel("Размер слева", { exact: true })
        .selectOption("large");
      await page
        .getByLabel("Размер справа", { exact: true })
        .selectOption("small");
      await page.getByLabel("Общая прокрутка").uncheck();
      await page.getByLabel("Масштаб", { exact: true }).fill("65");
      await page
        .getByRole("textbox", { name: "Метка справа", exact: true })
        .fill("card");
      await page
        .getByRole("textbox", { name: "Метка справа", exact: true })
        .press("Tab");
      await rightFrame
        .contentFrame()
        .locator("body")
        .evaluate((body) => body.ownerDocument.defaultView!.scrollTo(0, 130));
      await page.waitForFunction(
        () =>
          document.querySelector<HTMLIFrameElement>(
            'iframe[title="Справа · HTML sample"]',
          )?.contentWindow?.scrollY === 130,
      );
      await page
        .getByRole("button", {
          name: "Скопировать параметры сравнения",
          exact: true,
        })
        .click();
      const raw = await page.evaluate(() => navigator.clipboard.readText());
      const converted = JSON.parse(raw);
      assert.equal(converted.zoom, 65);
      assert.equal(converted.sides[1].area, "card");
      assert.deepEqual(converted.sides[1].scroll, [0, 130]);
      assert.deepEqual(converted.sides[1].viewport, {
        width: 390,
        height: 660,
      });
      assert.equal(converted.sides[1].bounds.width, 300);
      await page.reload();
      await page
        .getByText("Параметры сравнения восстановлены", { exact: true })
        .waitFor();
      assert.equal(await left.inputValue(), "figma");
      assert.equal(await right.inputValue(), "html");
      assert.equal(
        await page.getByLabel("Масштаб", { exact: true }).inputValue(),
        "65",
      );
      await page.waitForFunction(
        () =>
          document.querySelector<HTMLIFrameElement>(
            'iframe[title="Справа · HTML sample"]',
          )?.contentWindow?.scrollY === 130,
      );
      await rightFrame
        .contentFrame()
        .locator("[data-design-element]")
        .evaluate((element) => element.remove());
      await page.getByRole("alert").filter({ hasText: "Найдено: 0" }).waitFor();
      assert.equal(
        await page
          .getByRole("button", {
            name: "Скопировать параметры сравнения",
            exact: true,
          })
          .isEnabled(),
        false,
      );
      await page.getByText("Восстановить сравнение", { exact: true }).click();
      const json = page.getByLabel("Параметры сравнения JSON", { exact: true });
      await json.fill(raw);
      await page.evaluate(() => {
        const fixture = Reflect.get(window, "comparisonCase") as {
          sources: { figma?: { revision: string } }[];
        };
        fixture.sources[2]!.figma!.revision = "v2";
      });
      await page
        .getByRole("button", { name: "Применить параметры", exact: true })
        .click();
      await page
        .getByText("Один из источников изменился. Выберите его заново.", {
          exact: true,
        })
        .waitFor();
      await right.selectOption("isolated");
      const isolatedFrame = page.locator(
        'iframe[title="Справа · HTML isolated"]',
      );
      assert.equal(
        await isolatedFrame.getAttribute("sandbox"),
        "allow-scripts allow-same-origin",
      );
      assert.equal(await isolatedFrame.getAttribute("credentialless"), "");
      assert.equal(
        await page
          .getByRole("textbox", { name: "Метка справа", exact: true })
          .count(),
        0,
      );
      await page.evaluate(() => {
        const fixture = Reflect.get(window, "comparisonCase") as {
          memoryKey: string;
        };
        fixture.memoryKey = "web:sample:fixture-b:rev1";
      });
      assert.equal(
        await page.getByLabel("Масштаб", { exact: true }).inputValue(),
        "100",
      );
      await page
        .getByRole("button", { name: "Применить параметры", exact: true })
        .click();
      await page
        .getByText(
          "Сравнение относится к другому фрейму, набору данных или ревизии.",
          { exact: true },
        )
        .waitFor();
    } finally {
      await browser.close();
    }
  },
);
