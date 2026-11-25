import assert from "node:assert/strict";

export async function smokeDesignInspector(chromium, url) {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.context().route("https://design.example/**", route => route.fulfill({ body: "" }));
    await page.goto(url + "/characters");
    const card = page.getByRole("heading", { name: "Эйра Полуночная" });
    await card.waitFor();
    const dock = page.getByRole("navigation", { name: "Инструменты OpenDesign" });
    const select = dock.getByRole("button", { name: "Выбрать компонент" });
    await select.click();
    const popup = page.waitForEvent("popup");
    await page.getByRole("button", { name: "Удалить", exact: true }).first().click();
    const frame = await popup;
    await frame.waitForURL(url => url.pathname.endsWith("/components/card/character.html"), { waitUntil: "commit" });
    await frame.close();
    await card.waitFor();
    await page.getByRole("button", { name: "Создать", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Создать", exact: true }).click();
    await dialog.getByRole("alert").waitFor();
    const screen = dock.getByRole("link", { name: "Открыть экран в OpenDesign" });
    assert.match(await screen.getAttribute("href"), /\/screens\/characters\/list-invalid\.html$/);
    await select.click();
    await page.keyboard.press("Escape");
    await dialog.waitFor();
    assert.equal(await select.getAttribute("aria-pressed"), "false");
  } finally {
    await browser.close();
  }
}

// Настоящий production-сервер и UI: без route.fulfill и подмены API.
export async function smoke(chromium, url, displayName, output, signal) {
  const browser = await chromium.launch({ headless: true });
  const abort = () => { void browser.close(); };
  signal?.addEventListener("abort", abort, { once: true });
  try {
    for (const viewport of [{ width: 1365, height: 900 }, { width: 390, height: 844 }]) {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      page.setDefaultTimeout(15_000);
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
      try {
        await page.goto(url);
        assert.ok((await page.title()).includes(displayName));
        await page.getByRole("link", { name: "Открыть пример" }).click();
        await page.getByRole("heading", { name: "Эйра Полуночная" }).waitFor();
        const width = await page.evaluate(() => document.documentElement.scrollWidth);
        assert.ok(width <= viewport.width, `страница ${width}px шире viewport ${viewport.width}px`);
        await page.getByRole("button", { name: "Создать", exact: true }).click();
        const dialog = page.getByRole("dialog");
        await dialog.getByRole("button", { name: "Создать", exact: true }).click();
        await dialog.getByRole("alert").waitFor();
        assert.equal(await page.getByRole("navigation", { name: "Инструменты OpenDesign" }).count(), 0);
        assert.equal(await page.locator('[href*="/projects/test/files/"], [data-design-frame]').count(), 0);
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
