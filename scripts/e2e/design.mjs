import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// Фреймы должны работать с диска: так ловятся абсолютные URL и скрытые запросы к API.
export async function smokeDesign(chromium, projectDir, signal) {
  const browser = await chromium.launch({ headless: true });
  const abort = () => { void browser.close(); };
  signal?.addEventListener("abort", abort, { once: true });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("requestfailed", request => errors.push(request.url()));
    const root = pathToFileURL(join(projectDir, "index.html")).href;
    await page.goto(root);
    await page.getByRole("link", { name: "Компоненты, токены и все состояния экранов" }).click();
    const urls = await page.locator("li a").evaluateAll(links => links.map(link => link.href));
    assert.ok(urls.some(url => url.endsWith("/components/button/async-click.html")));
    assert.ok(urls.some(url => url.endsWith("/screens/characters/list-invalid.html")));
    for (const url of urls) {
      await page.goto(url);
      assert.ok(await page.locator("#frame").evaluate(el => el.childElementCount > 0), url);
      assert.ok(await page.locator("body").evaluate(el => getComputedStyle(el).getPropertyValue("--spacing-06").trim()), url);
    }

    const frame = path => new URL("opendesign-build/v1/" + path + ".html", root).href;
    await page.goto(frame("components/button/async-click"));
    await page.getByRole("button", { name: "Сохранить" }).click();
    await page.locator("button[is-loading]").waitFor();
    await page.locator("button[is-loading]").waitFor({ state: "detached" });
    await page.goto(frame("components/card/with-action"));
    await page.getByRole("button").click();
    assert.match(await page.getByRole("status").innerText(), /1/);
    await page.goto(frame("screens/characters/empty-invalid"));
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("alert").waitFor();
    await dialog.getByRole("textbox").fill("Ива");
    await dialog.getByRole("button", { name: "Создать" }).click();
    await page.getByRole("heading", { name: "Ива" }).waitFor();

    await page.goto(root);
    await page.getByRole("link", { name: /Отметка прибытия/ }).click();
    await page.getByRole("link", { name: /Без сети/ }).click();
    await page.getByRole("button", { name: "Восстановить связь" }).click();
    await page.getByText("Доставлено", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    return { frames: urls.length };
  } finally {
    signal?.removeEventListener("abort", abort);
    await browser.close();
  }
}
