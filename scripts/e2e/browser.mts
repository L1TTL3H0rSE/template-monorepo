import assert from "node:assert/strict";
import type { BrowserType } from "playwright";

export async function smokeOpenDesignDevTools(chromium: BrowserType, url: string) {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.setDefaultTimeout(30_000);
    const requests: string[] = [];
    page.on("request", (request) => requests.push(new URL(request.url()).pathname));
    await page.goto(url);
    await page.getByRole("button", { name: "Выбрать компонент" }).waitFor();
    const [devtools] = await Promise.all([
      page.waitForEvent("framenavigated", {
        predicate: (frame) => frame.url().includes("/__nuxt_devtools__/client/"),
      }),
      page.keyboard.press("Alt+Shift+d"),
    ]);
    await devtools.getByText("Get Started", { exact: true }).click();
    const tab = devtools.locator('a[href$="/modules/custom-opendesign"]');
    await devtools.getByRole("button", { name: /^\d+$/u }).click();
    await tab.waitFor();
    assert.ok(!requests.some((path) => path.includes("/__opendesign/")));
    const connected = page.waitForEvent("websocket", {
      predicate: (ws) => new URL(ws.url()).pathname.endsWith("/opendesign-hmr"),
    }).then(async (ws) => {
      await ws.waitForEvent("framereceived", {
        predicate: ({ payload }) => payload.toString().includes('"type":"connected"'),
        timeout: 15_000,
      });
      return new URL(ws.url());
    });
    const [hmr] = await Promise.all([connected, tab.click()]);
    const catalog = devtools.frameLocator('iframe[src$="/__opendesign/"]');
    await catalog.getByRole("heading", { name: "Витрина интерфейсов" }).waitFor();
    await catalog.frameLocator('iframe[src*="/frame.html"]').locator("#frame > *").first().waitFor();
    assert.equal(hmr.host, new URL(url).host);
    const frame = page.frames().find((item) => item.url().includes("/__opendesign/frame.html"));
    assert.ok(frame);
    assert.equal(new URL(frame.url()).origin, new URL(url).origin);
  } finally {
    await browser.close();
  }
}

export async function smokeDesignInspector(chromium: BrowserType, url: string, displayName: string) {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.context().route("https://design.example/**", route => route.fulfill({ body: "" }));
    await page.goto(url);
    await page.waitForFunction(title => document.title === title, `${displayName} — главная`);
    await page.goto(url + "/characters");
    const card = page.getByRole("heading", { name: "Эйра Полуночная" });
    await card.waitFor();
    const dock = page.getByRole("complementary", { name: "Инструменты OpenDesign" });
    const select = dock.getByRole("button", { name: /Выбрать компонент|Отменить выбор/u });
    await select.click();
    const popup = page.waitForEvent("popup");
    await page.getByRole("button", { name: "Удалить", exact: true }).first().click();
    const frame = await popup;
    await frame.waitForURL(target => /\/api\/projects\/[^/]+\/raw\/index\.html$/u.test(target.pathname) &&
      new URLSearchParams(target.hash.slice(1)).get("frame") === "opendesign-build/v1/components/card/character.html", { waitUntil: "commit" });
    const catalogPath = new URL(frame.url()).pathname;
    await frame.close();
    await card.waitFor();
    await page.getByRole("button", { name: "Создать", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Создать", exact: true }).click();
    await dialog.getByRole("alert").waitFor();
    await dialog.getByRole("button", { name: "Выбрать компонент" }).waitFor();
    const screen = dock.getByRole("link", { name: "Открыть экран в OpenDesign" });
    const targetHref = await screen.getAttribute("href");
    assert.ok(targetHref);
    const target = new URL(targetHref);
    assert.equal(target.pathname, catalogPath);
    assert.equal(new URLSearchParams(target.hash.slice(1)).get("frame"), "opendesign-build/v1/screens/characters/list-invalid.html");
    await select.click();
    await page.locator(".modal__backdrop").click({ position: { x: 4, y: 4 } });
    await dock.getByText("Здесь нет привязки к витрине. Выберите выделенный компонент.", { exact: true }).waitFor();
    assert.equal(await select.getAttribute("aria-pressed"), "false");
    await dialog.waitFor();
    await select.click();
    const modalField = page.waitForEvent("popup");
    await dialog.getByRole("textbox", { name: "Имя" }).click();
    const fieldPopup = await modalField;
    await fieldPopup.waitForURL(target => new URLSearchParams(target.hash.slice(1)).get("frame") === "opendesign-build/v1/components/text-field/with-error.html", { waitUntil: "commit" });
    await fieldPopup.close();
    await select.click();
    await page.keyboard.press("Escape");
    await dialog.waitFor();
    assert.equal(await select.getAttribute("aria-pressed"), "false");
    await dialog.getByRole("button", { name: "Отмена" }).click();
    await card.getByRole("link").click();
    await page.getByRole("button", { name: "Переименовать" }).click();
    const name = page.getByRole("textbox", { name: "Имя персонажа" });
    await name.fill(" ");
    await name.press("Enter");
    await page.getByRole("alert").filter({ hasText: "Минимум 2 символа" }).waitFor();
    const profileHref = await screen.getAttribute("href");
    assert.ok(profileHref);
    const profileTarget = new URL(profileHref);
    assert.equal(new URLSearchParams(profileTarget.hash.slice(1)).get("frame"), "opendesign-build/v1/screens/character-profile/invalid.html");
    await name.fill("А".repeat(61));
    await name.press("Enter");
    await page.getByRole("alert").filter({ hasText: "Максимум 60 символов" }).waitFor();
    const longNameHref = await screen.getAttribute("href");
    assert.ok(longNameHref);
    const longName = new URL(longNameHref);
    assert.equal(new URLSearchParams(longName.hash.slice(1)).get("frame"), "opendesign-build/v1/screens/character-profile/invalid-long.html");
    await select.click();
    const fieldOpened = page.waitForEvent("popup");
    await name.click();
    const field = await fieldOpened;
    await field.waitForURL(target => target.pathname === catalogPath &&
      new URLSearchParams(target.hash.slice(1)).get("frame") === "opendesign-build/v1/components/text-field/profile-name-long.html", { waitUntil: "commit" });
    await field.close();
    await name.fill("  Ива  ");
    await name.press("Enter");
    await page.getByRole("heading", { name: "Ива", exact: true }).waitFor();
    await page.goBack();
    await page.getByRole("link", { name: "Ива", exact: true }).waitFor();
  } finally {
    await browser.close();
  }
}

// Настоящий production-сервер и UI: без route.fulfill и подмены API.
export async function smoke(chromium: BrowserType, url: string, displayName: string, output: string, signal?: AbortSignal) {
  const browser = await chromium.launch({ headless: true });
  const abort = () => { void browser.close(); };
  signal?.addEventListener("abort", abort, { once: true });
  try {
    for (const viewport of [{ width: 1365, height: 900 }, { width: 390, height: 844 }]) {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      page.setDefaultTimeout(15_000);
      const errors: string[] = [];
      const feedbackRequests: string[] = [];
      page.on("request", request => {
        if (new URL(request.url()).pathname.startsWith("/design-feedback/v1")) {
          feedbackRequests.push(request.url());
        }
      });
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
      try {
        await page.goto(url);
        await page.waitForFunction(name => document.title.includes(name), displayName);
        await page.getByRole("link", { name: "Открыть пример" }).click();
        await page.getByRole("heading", { name: "Эйра Полуночная" }).waitFor();
        const width = await page.evaluate(() => document.documentElement.scrollWidth);
        assert.ok(width <= viewport.width, `страница ${width}px шире viewport ${viewport.width}px`);
        await page.getByRole("button", { name: "Создать", exact: true }).click();
        const dialog = page.getByRole("dialog");
        await dialog.getByRole("button", { name: "Создать", exact: true }).click();
        await dialog.getByRole("alert").waitFor();
        assert.equal(await page.getByRole("complementary", { name: "Инструменты OpenDesign" }).count(), 0);
        assert.equal(await page.locator('[href*="/api/projects/test/raw/"]').count(), 0);
        await dialog.getByRole("textbox", { name: "Имя", exact: true }).fill("Сквозной персонаж");
        await dialog.getByRole("button", { name: "Создать", exact: true }).click();
        await dialog.waitFor({ state: "hidden" });
        await page.getByRole("heading", { name: "Сквозной персонаж", exact: true }).waitFor();
        await page.getByPlaceholder("Поиск по имени").fill("Сквозной");
        // Исчезновение старой карточки бывает и во время загрузки. Ждём сам
        // отфильтрованный результат, иначе smoke принимает pending за пустой список.
        await page.waitForFunction(() => {
          const names = [...document.querySelectorAll("h5")].map(node => node.textContent?.trim());
          return names.length === 1 && names[0] === "Сквозной персонаж";
        });
        assert.equal(await page.getByRole("button", { name: "Удалить", exact: true }).count(), 1);
        await page.screenshot({ path: `${output}-${viewport.width}.png`, fullPage: true });
        await page.getByRole("button", { name: "Удалить", exact: true }).click();
        await page.getByText("Ничего не найдено.", { exact: true }).waitFor();
        await page.reload();
        // Mock хранит записи в памяти: reload восстанавливает исходную фикстуру.
        await page.getByRole("heading", { name: "Эйра Полуночная" }).waitFor();
        assert.equal(await page.getByRole("heading", { name: "Сквозной персонаж", exact: true }).count(), 0);
        await page.getByRole("link", { name: "Эйра Полуночная", exact: true }).click();
        await page.getByRole("button", { name: "Переименовать" }).click();
        await page.getByRole("textbox", { name: "Имя персонажа" }).fill("Ива");
        assert.deepEqual(feedbackRequests, []);
        assert.equal(await page.getByRole("complementary", { name: "Инструменты OpenDesign" }).count(), 0);
        await page.getByRole("button", { name: "Сохранить" }).click();
        await page.getByRole("heading", { name: "Ива", exact: true }).waitFor();
        await page.goBack();
        await page.getByRole("link", { name: "Ива", exact: true }).waitFor();
        assert.deepEqual(errors, [], "ошибки браузера");
      } catch (error) {
        await page.screenshot({ path: `${output}-${viewport.width}-failure.png`, fullPage: true }).catch(() => {});
        throw error;
      } finally { await context.close(); }
    }
  } finally {
    signal?.removeEventListener("abort", abort);
    await browser.close();
  }
}
