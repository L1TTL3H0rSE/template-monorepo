import assert from "node:assert/strict";
import type { BrowserType, Page } from "playwright";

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
    await smokeNuxtRoute(await browser.newPage(), url);
  } finally {
    await browser.close();
  }
}

export async function smokeNuxtRoute(page: Page, origin: string) {
  const base = origin + "/__opendesign/";
  const requests: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (/^\/(?:api|__opendesign-no-backend__)\//u.test(path)) requests.push(path);
  });
  page.setDefaultTimeout(30_000);
  await page.goto(base + "#frame=screens/characters/list&runtime=nuxt&device=390x844&element=character-search");
  const preview = page.frameLocator("iframe[data-design-native]");
  await page.locator('[data-design-app-state="ready"]').waitFor({ state: "attached" });
  await preview.getByRole("navigation").waitFor();
  await preview.getByRole("contentinfo").waitFor();
  assert.equal(await preview.locator("[data-design-ui]").count(), 0);
  assert.ok(await preview.getByPlaceholder("Поиск по имени").evaluate(node => node === document.activeElement));
  assert.equal(await preview.locator("body").evaluate(() => innerWidth), 390);
  await page.locator("iframe[data-design-native]").evaluate(frame => frame.scrollIntoView({ block: "center" }));
  await preview.getByRole("button", { name: "Создать", exact: true }).click();
  await preview.getByRole("dialog").getByRole("button", { name: "Отмена" }).click();
  await preview.getByRole("dialog").waitFor({ state: "hidden" });
  // Меняем именно Pinia-store работающей страницы. Независимая копия
  // контроллера из демонстрационного фрейма не пройдёт эту проверку.
  await preview.locator("body").evaluate(async () => {
    const source = performance.getEntriesByType("resource")
      .find((entry) => new URL(entry.name).pathname.endsWith("/stores/characters.ts"));
    if (!source) throw new Error("Страница обошла настоящий стор персонажей.");
    const { useCharactersStore } = await import(source.name);
    const store = useCharactersStore();
    store.pagination.perPage = 1;
    await store.load();
  });
  await preview.getByRole("button", { name: "Вперёд" }).click();
  await preview.getByRole("link", { name: "Каспиан Верт" }).click();
  await preview.getByRole("button", { name: "Переименовать" }).click();
  await preview.getByRole("textbox", { name: "Имя персонажа" }).fill("Каспиан Озёрный");
  await preview.getByRole("button", { name: "Сохранить" }).click();
  await preview.getByRole("heading", { name: "Каспиан Озёрный", exact: true }).waitFor();
  await preview.getByRole("navigation").getByRole("link", { name: "Персонажи" }).click();
  await preview.getByRole("link", { name: "Каспиан Озёрный" }).waitFor();
  await page.getByRole("button", { name: "Повторить запуск", exact: true }).click();
  await preview.getByRole("link", { name: "Каспиан Верт" }).waitFor();
  assert.deepEqual(requests, [], "Nuxt-фикстура обратилась к внешнему порту приложения");

  const profile = base + "#frame=screens/character-profile/view&runtime=nuxt&fixture=";
  await page.goto(profile + "missing");
  await page.getByText("Ошибка Nuxt-фикстуры.", { exact: true }).waitFor();
  await page.goto(profile + "22222222-2222-2222-2222-222222222222");
  await preview.getByRole("heading", { name: "Каспиан Верт", exact: true }).waitFor();
  const inspection = page.waitForResponse(response => new URL(response.url()).pathname.endsWith("/__design_audit__"));
  await page.getByRole("button", { name: /Запустить · Заменить занятое имя/u }).click();
  const result = await (await inspection).json();
  assert.equal(result.side, "nuxt");
  assert.equal(result.observedFrame, "screens/character-profile/view");
  assert.deepEqual(result.violations, []);
  await page.getByText("Сценарий пройден · rename-corrected", { exact: true }).waitFor();
  // Изолированный запуск не изменяет открытый пользователем экземпляр.
  await preview.getByRole("heading", { name: "Каспиан Верт", exact: true }).waitFor();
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
    await frame.waitForURL(target => target.origin === new URL(url).origin && target.pathname.endsWith("/__opendesign/") &&
      new URLSearchParams(target.hash.slice(1)).get("frame") === "components/card/character", { waitUntil: "commit" });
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
    assert.equal(new URLSearchParams(target.hash.slice(1)).get("frame"), "screens/characters/list-invalid");
    await select.click();
    await page.locator(".modal__backdrop").click({ position: { x: 4, y: 4 } });
    await dock.getByText("Здесь нет привязки к витрине. Выберите выделенный компонент.", { exact: true }).waitFor();
    assert.equal(await select.getAttribute("aria-pressed"), "false");
    await dialog.waitFor();
    await select.click();
    const modalField = page.waitForEvent("popup");
    await dialog.getByRole("textbox", { name: "Имя" }).click();
    const fieldPopup = await modalField;
    await fieldPopup.waitForURL(target => new URLSearchParams(target.hash.slice(1)).get("frame") === "components/text-field/with-error", { waitUntil: "commit" });
    await fieldPopup.close();
    await select.click();
    await page.keyboard.press("Escape");
    await dialog.waitFor();
    assert.equal(await select.getAttribute("aria-pressed"), "false");
    await dialog.getByRole("button", { name: "Отмена" }).click();
    await page.getByRole("link", { name: "Каспиан Верт" }).click();
    await page.getByRole("button", { name: "Переименовать" }).click();
    const name = page.getByRole("textbox", { name: "Имя персонажа" });
    await name.fill(" ");
    await name.press("Enter");
    await page.getByRole("alert").filter({ hasText: "Минимум 2 символа" }).waitFor();
    const profileHref = await screen.getAttribute("href");
    assert.ok(profileHref);
    const profileTarget = new URL(profileHref);
    const profileParams = new URLSearchParams(profileTarget.hash.slice(1));
    assert.equal(profileParams.get("frame"), "screens/character-profile/invalid");
    assert.equal(profileParams.get("fixture"), "22222222-2222-2222-2222-222222222222");
    const editor = await dock.getByRole("link", { name: /Редактор/u }).getAttribute("href");
    assert.ok(editor && editor !== profileHref && new URL(editor).pathname.includes("/projects/"));
    await name.fill("А".repeat(61));
    await name.press("Enter");
    await page.getByRole("alert").filter({ hasText: "Максимум 60 символов" }).waitFor();
    const longNameHref = await screen.getAttribute("href");
    assert.ok(longNameHref);
    const longName = new URL(longNameHref);
    assert.equal(new URLSearchParams(longName.hash.slice(1)).get("frame"), "screens/character-profile/invalid-long");
    await select.click();
    const fieldOpened = page.waitForEvent("popup");
    await name.click();
    const field = await fieldOpened;
    await field.waitForURL(target => target.pathname === catalogPath &&
      new URLSearchParams(target.hash.slice(1)).get("frame") === "components/text-field/profile-name-long", { waitUntil: "commit" });
    await field.close();
    await name.fill("  Ива  ");
    await name.press("Enter");
    await page.getByRole("heading", { name: "Ива", exact: true }).waitFor();
    await page.goBack();
    await page.getByRole("link", { name: "Ива", exact: true }).waitFor();
    await page.reload();
    await verifyRemovalLink(page);
  } finally {
    await browser.close();
  }
}

async function verifyRemovalLink(page: Page) {
  await page.getByRole("link", { name: "Каспиан Верт" }).waitFor();
  // Управляем длительностью запроса через порт, чтобы детерминированно открыть обе ссылки.
  await page.evaluate(async () => {
    const resources = performance.getEntriesByType("resource").map((entry) => new URL(entry.name));
    const moduleUrl = (suffix: string) => {
      const match = resources.find((url) => url.pathname.endsWith(suffix));
      if (!match) throw new Error("Не загружен модуль " + suffix);
      return match.href;
    };
    const { useCharactersStore } = await import(moduleUrl("/stores/characters.ts"));
    const { useApi } = await import(moduleUrl("/api/api.ts"));
    const { CharacterActionError } = await import(moduleUrl("/contracts/character.ts"));
    const store = useCharactersStore();
    store.pagination.perPage = 1;
    await store.load();
    useApi().characters.remove = () => new Promise((_resolve, reject) => {
      window.addEventListener("reject-test-removal", () => reject(new CharacterActionError(
        "Не удалось удалить персонажа. Попробуйте ещё раз.",
      )), { once: true });
    });
  });
  await page.getByRole("button", { name: "Вперёд" }).click();
  await page.getByRole("link", { name: "Каспиан Верт" }).waitFor();
  await page.getByRole("button", { name: "Удалить" }).click();
  const link = page.getByRole("link", { name: "Открыть экран в OpenDesign" });
  for (const state of ["removing", "remove-error"]) {
    if (state === "remove-error") {
      await page.evaluate(() => window.dispatchEvent(new Event("reject-test-removal")));
      await page.getByRole("alert").filter({ hasText: "Не удалось удалить персонажа." }).waitFor();
    }
    const href = await link.getAttribute("href");
    assert.ok(href);
    assert.equal(new URLSearchParams(new URL(href).hash.slice(1)).get("frame"), "screens/characters/" + state);
    const opening = page.waitForEvent("popup");
    await link.click();
    const catalog = await opening;
    try {
      await catalog.waitForURL(url => new URLSearchParams(url.hash.slice(1)).get("frame") === "screens/characters/" + state);
      await catalog.getByRole("button", { name: "Сравнить", exact: true }).click();
      await catalog.reload();
      const panes = catalog.locator(".preview__comparison iframe");
      await panes.nth(1).waitFor({ state: "attached" });
      for (const pane of await panes.all()) {
        const view = pane.contentFrame();
        await view.getByText("2 / 3", { exact: true }).waitFor();
        await view.getByRole("link", { name: "Каспиан Верт", exact: true }).waitFor();
        assert.equal(await view.locator(".character-card__name").count(), 1);
        if (state === "removing") {
          assert.equal(await view.getByRole("button", { name: "Удалить" }).getAttribute("aria-busy"), "true");
        } else {
          await view.getByRole("alert").filter({ hasText: "Не удалось удалить персонажа." }).waitFor();
        }
      }
    } finally { await catalog.close(); }
  }
}

// Настоящий production-сервер и UI: без route.fulfill и подмены API.
export async function smoke(chromium: BrowserType, url: string, displayName: string, output: string, signal?: AbortSignal) {
  const probe = await fetch(new URL("/__opendesign-fixtures/screens/characters/list", url), {
    method: "HEAD",
    signal,
  });
  assert.notEqual(probe.status, 204, "Маршрут Nuxt-фикстуры попал в production");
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
          const names = [...document.querySelectorAll(".character-card__name")].map(node => node.textContent?.trim());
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
        const name = page.getByRole("textbox", { name: "Имя персонажа" });
        const save = page.getByRole("button", { name: "Сохранить" });
        await name.fill("Аргус Филч");
        await save.click();
        const conflict = page.getByRole("alert").filter({ hasText: "Это имя уже занято. Введите другое." });
        await conflict.waitFor();
        assert.equal(await name.inputValue(), "Аргус Филч");
        assert.equal(await name.getAttribute("aria-invalid"), "true");
        assert.ok(await save.isEnabled());
        await name.fill("Ива");
        await conflict.waitFor({ state: "hidden" });
        assert.deepEqual(feedbackRequests, []);
        assert.equal(await page.getByRole("complementary", { name: "Инструменты OpenDesign" }).count(), 0);
        await save.click();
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
