import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { chromium, type Locator, type Page } from "playwright";

import { compareImages } from "../src/cli/visual-comparison.mts";

const server = process.env.OPENDESIGN_BROWSER_URL;
const project = process.env.DESIGN_APP ?? "web";
const sides = ["html", "vue"] as const;
const probe = resolve(import.meta.dirname, "shared-parameters/index.html");

// Дробная координата кадра меняет сглаживание текста. Поэтому на время снимка
// каждый кадр встаёт в один и тот же угол.
async function snapshot(directory: string, frame: Locator) {
  const pin = (style: string) =>
    frame.evaluate((element, value) => {
      element.setAttribute("style", value);
    }, style);
  await pin("position: fixed; inset: 0 auto auto 0; border: 0; z-index: 1");
  const image = await frame.screenshot({ animations: "disabled" });
  await pin("border: 0");
  const file = createHash("sha256").update(image).digest("hex") + ".png";
  writeFileSync(join(directory, file), image);
  return file;
}

// Исходная пара по тем же адресам, что открывает витрина и старые ссылки.
async function original(page: Page, path: string, height: number) {
  await page.setContent(
    `<iframe width="390" height="${height}" style="border:0"></iframe>`,
  );
  const frame = page.locator("iframe");
  await frame.evaluate((element: HTMLIFrameElement, src) => {
    return new Promise((done) => {
      element.onload = done;
      element.src = src;
    });
  }, new URL(path, server!).href);
  return frame;
}

test(
  "Одна настройка меняет HTML и Vue, сброс возвращает исходную пару",
  { skip: !server },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "shared-parameters-"));
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext({
        viewport: { width: 1000, height: 1300 },
      });
      const judge = await context.newPage();
      // Правило штатной сверки: шум растеризации разницей не считается.
      async function alike(a: string, b: string, message: string) {
        const [left, right] = [a, b].map((image) => ({
          status: "ok" as const,
          layout: "same",
          image,
        }));
        const result = await compareImages(judge, directory, left, right);
        assert.ok(result?.equal, message + ": " + JSON.stringify(result));
      }
      const page = await context.newPage();
      const failures: string[] = [];
      page.on("pageerror", ({ message }) => failures.push(message));
      await page.goto(
        new URL(
          "@fs/" + probe.replaceAll("\\", "/").replace(/^\//u, ""),
          server!,
        ).href,
      );

      const button = page.getByRole("region", { name: "Кнопка" });
      const buttons = sides.map((side) =>
        button.locator(`iframe[title="Кнопка · ${side}"]`),
      );
      const labelled = (name: string) =>
        Promise.all(
          buttons
            .map((frame) =>
              frame.contentFrame().getByRole("button", { name, exact: true }),
            )
            .map((target) => target.waitFor()),
        );
      const loads = () =>
        Promise.all(
          buttons.map((frame) =>
            frame
              .contentFrame()
              .locator("body")
              .evaluate(() => performance.timeOrigin),
          ),
        );
      async function same(frames: Locator[]) {
        const html = await snapshot(directory, frames[0]!);
        const vue = await snapshot(directory, frames[1]!);
        await alike(html, vue, "HTML и Vue выглядят по-разному");
        return html;
      }

      await labelled("Действие");
      const initial = await same(buttons);
      const documents = await loads();
      const label = button.getByLabel("Подпись");
      const views = new Set([initial]);
      for (const text of [
        "Сохранить изменения в карточке",
        '<img src="x" onerror="throw 1">',
        "",
      ]) {
        await label.fill(text);
        await labelled(text);
        for (const [loading, disabled] of [
          [false, false],
          [true, false],
          [true, true],
          [false, true],
        ] as const) {
          await button.getByLabel("Занята").setChecked(loading);
          await button.getByLabel("Недоступна").setChecked(disabled);
          for (const frame of buttons) {
            await frame
              .contentFrame()
              .locator(
                "button" +
                  (loading ? "[aria-busy]" : ":not([aria-busy])") +
                  (disabled ? ":disabled" : ":enabled"),
              )
              .waitFor();
          }
          views.add(await same(buttons));
          const [html, vue] = await Promise.all(
            buttons.map((frame) =>
              frame.contentFrame().locator("body").ariaSnapshot(),
            ),
          );
          assert.equal(html, vue);
        }
      }
      assert.equal(views.size, 13, "каждое сочетание должно менять вид");
      await button.getByRole("button", { name: "Сбросить" }).click();
      await labelled("Действие");
      await alike(await same(buttons), initial, "сброс не вернул кнопку");
      assert.deepEqual(await loads(), documents, "кадры не перезагружались");

      const plain = await context.newPage();
      const primary = [
        "__design__/design-system/frames/button.html?state=primary",
        "frame.html?frame=components/button/primary",
      ];
      for (const path of primary) {
        const frame = await original(plain, path, 120);
        await frame.contentFrame().getByRole("button").waitFor();
        await alike(
          await snapshot(directory, frame),
          initial,
          "копия отличается от исходной кнопки",
        );
      }

      if (project === "web") {
        const list = page.getByRole("region", { name: "Персонажи" });
        const screens = sides.map((side) =>
          list.locator(`iframe[title="Персонажи · ${side}"]`),
        );
        const shows = (find: (frame: Locator) => Locator) =>
          Promise.all(screens.map((frame) => find(frame).waitFor()));
        const name = (text: string) => (frame: Locator) =>
          frame.contentFrame().getByRole("link", { name: text, exact: true });
        await shows(name("Эйра Полуночная"));
        const all = await same(screens);

        const total = list.getByLabel("Всего страниц");
        const current = list.getByLabel("Страница", { exact: true });
        const removal = list.getByLabel("Каспиан Верт");
        await total.fill("3");
        await current.fill("2");
        await removal.selectOption({ label: "Удаляется" });
        await shows((frame) =>
          frame
            .contentFrame()
            .getByRole("button", { name: "Удалить" })
            .and(frame.contentFrame().locator("[aria-busy=true]")),
        );
        await shows((frame) => frame.contentFrame().getByText("2 / 3"));
        const pending = await same(screens);
        await removal.selectOption({ label: "Не удалось удалить" });
        await shows((frame) =>
          frame
            .contentFrame()
            .getByRole("alert")
            .filter({ hasText: "Не удалось удалить персонажа" }),
        );
        const failed = await same(screens);
        assert.notEqual(failed, pending);

        await current.fill("4");
        await current.press("Tab");
        await list
          .getByRole("alert")
          .filter({ hasText: "Страница: введите целое число от 1 до 3." })
          .waitFor();
        await alike(await same(screens), failed, "последний вид потерян");
        await list.getByRole("button", { name: "Сбросить" }).click();
        await shows(name("Эйра Полуночная"));
        await alike(await same(screens), all, "сброс не вернул список");

        // Старая ссылка с данными страницы открывает тот же вид, что и поля.
        const caspian =
          "characters:page=2&pages=3&row=22222222-2222-2222-2222-222222222222%3Aerror";
        for (const path of [
          "__design__/opendesign-build/pages/prototypes/characters/v2/index.html?state=list",
          "frame.html?frame=screens/characters/list",
        ]) {
          const frame = await original(
            plain,
            path + "&fixture=" + encodeURIComponent(caspian),
            844,
          );
          await frame.contentFrame().getByRole("alert").waitFor();
          await alike(
            await snapshot(directory, frame),
            failed,
            "старая ссылка открыла другой вид",
          );
        }
      }
      // Проба живёт на адресе витрины и не должна менять её сохранённые опыты.
      assert.deepEqual(
        await page.evaluate(async () => [
          localStorage.length,
          sessionStorage.length,
          (await indexedDB.databases()).length,
        ]),
        [0, 0, 0],
      );
      assert.deepEqual(failures, []);
    } finally {
      await browser.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
