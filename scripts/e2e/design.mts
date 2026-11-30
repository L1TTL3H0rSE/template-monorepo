import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { BrowserType, Locator } from "playwright";
import type { catalog } from "../../frontend/applications/web/design/catalog.ts";

// Фреймы должны работать с диска: так ловятся абсолютные URL и скрытые запросы к API.
export async function smokeDesign(chromium: BrowserType, projectDir: string, signal?: AbortSignal) {
  const browser = await chromium.launch({ headless: true, ignoreDefaultArgs: ["--hide-scrollbars"] });
  const abort = () => { void browser.close(); };
  signal?.addEventListener("abort", abort, { once: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
    const errors: string[] = [];
    const prototypeRequests: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => {
      if (request.url().includes("/prototypes/catalog/")) prototypeRequests.push(request.url());
    });
    page.on("requestfailed", request => {
      // При быстром выборе состояния браузер отменяет ресурсы предыдущего iframe.
      const reason = request.failure()?.errorText;
      if (reason !== "net::ERR_ABORTED") errors.push(`${reason} ${request.url()}`);
    });
    const root = pathToFileURL(join(projectDir, "index.html")).href;
    const frame = (path: string) => new URL("opendesign-build/v1/" + path + ".html", root).href;
    await page.goto(root);
    const sections = page.getByRole("navigation", { name: "Разделы витрины" });
    const openFrame = page.getByRole("link", { name: "Открыть фрейм" });
    const preview = page.frameLocator("#frame-preview");
    await preview.getByRole("heading", { name: "Персонажи", exact: true }).waitFor();
    const search = page.getByRole("searchbox", { name: "Поиск по состояниям" });
    const results = page.locator("#state-results").getByRole("button");
    const leftEdge = () => page.locator(".catalog-header").evaluate(header => header.getBoundingClientRect().left);
    const scrolls = () => page.evaluate(() => document.documentElement.scrollHeight > innerHeight);
    const screenLeft = await leftEdge();
    assert.ok(await scrolls());
    await sections.getByRole("button", { name: "Компоненты" }).click();
    assert.equal(await scrolls(), false);
    assert.equal(await leftEdge(), screenLeft, "смена полосы прокрутки сдвинула витрину");
    await search.fill("  ИМЕНИ  ошибка ");
    assert.equal(await results.filter({ hasText: "Экраны · Персонажи" }).count(), 4);
    const profileErrors = results.filter({ hasText: "Экраны · Профиль персонажа" });
    assert.equal(await profileErrors.count(), 2);
    await results.filter({ hasText: "Пусто · Ошибка имени" }).click();
    assert.equal(await page.getByLabel("Список").inputValue(), "empty");
    assert.equal(await page.getByLabel("Диалог").inputValue(), "invalid");
    await preview.getByRole("dialog").getByRole("alert").waitFor();
    assert.equal(await openFrame.evaluate((link: HTMLAnchorElement) => link.href), frame("screens/characters/empty-invalid"));
    assert.equal(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("frame"), "opendesign-build/v1/screens/characters/empty-invalid.html");
    await page.reload();
    assert.equal(await page.getByLabel("Список").inputValue(), "empty");
    assert.equal(await page.getByLabel("Диалог").inputValue(), "invalid");
    const htmlVersion = page.getByRole("button", { name: "HTML · Артефакт" });
    const vueVersion = page.getByRole("button", { name: "Vue · Реализация" });
    // Обе версии содержат одинаковые контролы. Действовать можно после загрузки выбранного документа.
    async function switchVersion(button: Locator, url: string) {
      const [documentFrame] = await Promise.all([
        page.waitForEvent("framenavigated", target => target.parentFrame() === page.mainFrame() && target.url() === url),
        button.click(),
      ]);
      await documentFrame.waitForLoadState("load");
    }
    const previewSize = () => page.locator("#frame-preview").evaluate(el => [el.clientWidth, el.clientHeight]);
    const vueSize = await previewSize();
    const prototypeFile = "opendesign-build/pages/prototypes/characters/v1/empty-invalid.html";
    await switchVersion(htmlVersion, new URL(prototypeFile, root).href);
    assert.equal(await openFrame.evaluate((link: HTMLAnchorElement) => link.href), new URL(prototypeFile, root).href);
    assert.deepEqual(await previewSize(), vueSize);
    await preview.getByRole("dialog").getByRole("alert").waitFor();
    await preview.getByRole("dialog").getByRole("textbox", { name: "Имя", exact: true }).fill("Ива");
    await preview.getByRole("dialog").getByRole("button", { name: "Создать" }).click();
    await preview.getByRole("listitem").filter({ hasText: "Ива" }).waitFor();
    await page.reload();
    assert.equal(await htmlVersion.getAttribute("aria-pressed"), "true");
    await preview.getByRole("dialog").getByRole("alert").waitFor();
    await switchVersion(vueVersion, frame("screens/characters/empty-invalid"));
    assert.equal(await openFrame.evaluate((link: HTMLAnchorElement) => link.href), frame("screens/characters/empty-invalid"));
    await search.fill("несуществующее состояние");
    await page.getByText("Состояний не найдено", { exact: true }).waitFor();
    await search.press("Escape");
    assert.equal(await search.inputValue(), "");
    await search.fill("статус доставки доставлено");
    await search.press("ArrowDown");
    await page.keyboard.press("Enter");
    assert.equal(await page.getByLabel("Доставка").inputValue(), "received");
    await preview.getByText("Доставлено", { exact: true }).waitFor();
    await sections.getByRole("button", { name: "Экраны" }).click();
    await page.getByLabel("Список").selectOption("empty");
    await page.getByLabel("Диалог").selectOption("invalid");
    await preview.getByRole("dialog").getByRole("alert").waitFor();
    assert.equal(await openFrame.evaluate((link: HTMLAnchorElement) => link.href), frame("screens/characters/empty-invalid"));
    await sections.getByRole("button", { name: "Компоненты" }).click();
    await page.getByLabel("Состояние").selectOption("async-click");
    await preview.getByRole("button", { name: "Сохранить" }).waitFor();
    await sections.getByRole("button", { name: "Токены" }).click();
    await page.getByLabel("Группа").selectOption("typography");
    await preview.locator('#frame[data-state="typography"] > *').waitFor();
    const urls = await page.evaluate(() => {
      const { openDesignCatalog } = window as Window & { openDesignCatalog?: typeof catalog };
      if (!openDesignCatalog) throw new Error("Не загружен каталог OpenDesign");
      return openDesignCatalog.sections
        .filter(section => section.id !== "prototypes")
        .flatMap(section => section.items.flatMap(item => Object.values(item.frames)))
        .map(file => new URL(file, document.baseURI).href);
    });
    for (const url of urls) {
      await page.goto(url);
      assert.ok(await page.locator("#frame").evaluate(el => el.childElementCount > 0), url);
      assert.ok(await page.locator("body").evaluate(el => getComputedStyle(el).getPropertyValue("--spacing-06").trim()), url);
    }

    await page.goto(frame("components/button/async-click"));
    await page.getByRole("button", { name: "Сохранить" }).click();
    await page.locator("button[is-loading]").waitFor();
    await page.locator("button[is-loading]").waitFor({ state: "detached" });
    await page.goto(frame("components/card/with-action"));
    await page.getByRole("button").click();
    assert.match(await page.getByRole("status").innerText(), /1/);
    await page.goto(new URL("opendesign-build/index.html", root).href);
    assert.equal(await openFrame.evaluate((link: HTMLAnchorElement) => link.href), frame("screens/characters/list"));
    await page.getByLabel("Список").selectOption("empty");
    await page.getByLabel("Диалог").selectOption("invalid");
    await openFrame.click();
    assert.equal(page.url(), frame("screens/characters/empty-invalid"));
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("alert").waitFor();
    await dialog.getByRole("textbox").fill("Ива");
    await dialog.getByRole("button", { name: "Создать" }).click();
    await page.getByRole("heading", { name: "Ива" }).waitFor();

    await page.goto(new URL("opendesign-build/search.html", root).href);
    assert.equal(await search.inputValue(), "Ошибка имени");
    await profileErrors.filter({ has: page.getByText("Ошибка имени", { exact: true }) }).click();
    assert.equal(await openFrame.evaluate((link: HTMLAnchorElement) => link.href), frame("screens/character-profile/invalid"));
    await preview.getByRole("navigation").getByRole("link", { name: "Персонажи", exact: true }).waitFor();
    await preview.getByRole("alert").filter({ hasText: "Минимум 2 символа" }).waitFor();
    await switchVersion(htmlVersion, new URL("opendesign-build/pages/prototypes/profile/v1/invalid.html", root).href);
    await preview.getByRole("textbox", { name: "Имя персонажа" }).fill("Ива");
    await preview.getByRole("button", { name: "Сохранить" }).click();
    await preview.getByRole("heading", { name: "Ива", exact: true }).waitFor();
    await switchVersion(vueVersion, frame("screens/character-profile/invalid"));
    assert.equal(await preview.getByRole("textbox", { name: "Имя персонажа" }).inputValue(), "");
    assert.deepEqual(prototypeRequests, []);

    await page.goto(root + "#frame=opendesign-build/v1/components/text-field/with-error.html");
    assert.equal(await page.getByLabel("Состояние").inputValue(), "with-error");
    assert.equal(await openFrame.evaluate((link: HTMLAnchorElement) => link.href), frame("components/text-field/with-error"));
    await switchVersion(htmlVersion, new URL("prototypes/characters/v1/name-error.html", root).href);
    assert.equal(await preview.getByRole("alert").innerText(), "Минимум 2 символа");
    assert.equal(await openFrame.evaluate((link: HTMLAnchorElement) => link.href), new URL("prototypes/characters/v1/name-error.html", root).href);
    await page.getByLabel("Состояние").selectOption("disabled");
    assert.equal(await htmlVersion.count(), 0);
    assert.equal(await openFrame.evaluate((link: HTMLAnchorElement) => link.href), frame("components/text-field/disabled"));
    await page.getByLabel("Состояние").selectOption("with-error");
    assert.equal(await vueVersion.getAttribute("aria-pressed"), "true");
    for (const [section, state] of [
      ["screens", "screens/character-profile/view"],
      ["components", "components/text-field/with-error"],
    ]) {
      await page.goto(root + "#frame=opendesign-build/v1/" + state + ".html");
      await page.getByRole("button", { name: "Сравнить" }).click();
      const panes = page.locator(".preview__comparison iframe");
      assert.equal(await panes.count(), 2);
      for (const [device, width, height] of [["Телефон", 390, 844], ["Компьютер", 1280, 800]] as const) {
        await page.getByRole("button", { name: new RegExp(device) }).click();
        for (const pane of await panes.all()) {
          const doc = pane.contentFrame();
          await doc.locator("main").waitFor();
          assert.deepEqual(await doc.locator("body").evaluate(() => [innerWidth, innerHeight]), [width, height]);
          assert.equal(await doc.getByRole("banner").count(), section === "screens" ? 1 : 0);
          assert.equal(await doc.getByRole("contentinfo").count(), section === "screens" ? 1 : 0);
          if (section === "screens") {
            await doc.getByRole("heading", { name: "Эйра Полуночная", exact: true }).waitFor();
          } else {
            assert.equal(await doc.getByRole("alert").innerText(), "Минимум 2 символа");
          }
        }
        await page.reload();
        assert.equal(await page.getByRole("button", { name: new RegExp(device) }).getAttribute("aria-pressed"), "true");
        assert.equal(await page.getByRole("button", { name: "Сравнить" }).getAttribute("aria-pressed"), "true");
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: /Телефон/ }).click();
    await page.waitForFunction(() => {
      const panes = [...document.querySelectorAll(".preview__comparison .preview__surface")];
      return panes.length === 2 && panes.every(pane => pane.clientHeight > 0 && pane.clientHeight <= 200);
    });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto(root + "#frame=unknown");
    await page.getByLabel("Диалог").waitFor();
    assert.equal(await openFrame.evaluate((link: HTMLAnchorElement) => link.href), frame("screens/characters/list"));

    await page.goto(root);
    await sections.getByRole("button", { name: "Прототипы" }).click();
    await page.getByRole("button", { name: "Текстовое поле · С ошибкой" }).click();
    assert.equal(await htmlVersion.getAttribute("aria-pressed"), "true");
    assert.equal(await page.getByRole("heading", { name: "Текстовое поле" }).count(), 1);
    await sections.getByRole("button", { name: "Токены" }).click();
    await page.getByRole("link", { name: "Образцы для HTML" }).click();
    assert.ok(await page.locator("body").evaluate(el => getComputedStyle(el).getPropertyValue("--primary-main-color").trim()));
    await page.goto(root);
    await sections.getByRole("button", { name: "Прототипы" }).click();
    await page.getByRole("link", { name: "Эскиз витрины" }).click();
    await preview.getByRole("heading", { name: "Персонажи", exact: true }).waitFor();
    await sections.getByRole("button", { name: "Прототипы" }).click();
    await openFrame.click();
    await page.getByRole("button", { name: "Восстановить связь" }).click();
    await page.getByText("Доставлено", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    return { frames: urls.length };
  } finally {
    signal?.removeEventListener("abort", abort);
    await browser.close();
  }
}
