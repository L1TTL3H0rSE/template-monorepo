import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { chromium } from "playwright";

import { parseBoard } from "../src/catalog/board.ts";

const url = process.env.OPENDESIGN_BROWSER_URL;
const app = process.env.DESIGN_APP ?? "web";

test(
  "доска хранит варианты и заметки, передаёт выбор без личного текста и отклоняет файл другого приложения",
  { skip: !url },
  async (t) => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({
      viewport: { width: 1380, height: 910 },
    });
    page.setDefaultTimeout(18000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const frame =
      app === "web" ? "screens/characters/list" : "components/button/primary";
    await page.goto(url + "#frame=" + frame + "&compare=1");
    const open = () =>
      page.getByRole("button", { name: "Доска", exact: true }).click();
    await open();
    const dialog = page.getByRole("dialog", { name: "Доска макетов" });
    const cards = dialog.locator(".board__grid > li");
    await cards.nth(1).waitFor();
    assert.equal(await cards.count(), 2);
    await dialog.getByLabel("Название доски").fill("Варианты для формы");
    await cards
      .nth(1)
      .getByRole("button", { name: "Выбрать", exact: true })
      .click();
    await dialog.getByLabel("Размер кадра 2").selectOption("390x844");
    const note = dialog.getByLabel("Заметка к кадру 2");
    await note.fill("Личное наблюдение");
    if (app === "web") {
      await dialog
        .getByLabel("Добавить путь пользователя")
        .selectOption({ index: 1 });
      await cards.nth(2).waitFor();
      assert.match(await cards.nth(2).innerText(), /шаг/u);
    }
    const link = await dialog
      .getByRole("link", { name: /Ссылка/u })
      .getAttribute("href");
    assert.ok(link);
    const shared = new URLSearchParams(new URL(link).hash.slice(1)).get(
      "board",
    )!;
    const board = parseBoard(shared, app);
    assert.equal(board.selected, board.items[1]!.key);
    assert.equal(board.items[1]?.width, 390);
    assert.ok(!shared.includes("Личное наблюдение"));
    const file = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Скачать", exact: true }).click();
    const bytes = await readFile(await (await file).path());
    assert.equal(
      parseBoard(bytes.toString(), app).items[1]!.note,
      "Личное наблюдение",
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await open();
    await dialog.getByRole("button", { name: "Выбран", exact: true }).waitFor();
    assert.equal(await note.inputValue(), "Личное наблюдение");
    assert.ok(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    const lib = dialog.getByLabel("Мои доски");
    await lib.selectOption("");
    assert.equal(await cards.count(), 0);
    const upload = dialog.locator("input[type=file]");
    const load = (buffer: Buffer) =>
      upload.setInputFiles({
        name: "trial.board.json",
        mimeType: "application/json",
        buffer,
      });
    await load(Buffer.from(JSON.stringify({ ...board, app: "elsewhere" })));
    await dialog.getByRole("alert").waitFor();
    assert.equal(await cards.count(), 0);
    await load(bytes);
    await cards.nth(1).waitFor();
    assert.equal(await note.inputValue(), "Личное наблюдение");
    const guest = await browser.newPage();
    guest.setDefaultTimeout(18000);
    await guest.goto(link);
    await guest.getByRole("button", { name: "Выбран", exact: true }).waitFor();
    assert.equal(await guest.getByLabel("Заметка к кадру 2").inputValue(), "");
    assert.equal(
      await guest.locator(".board__grid > li").count(),
      board.items.length,
    );
    assert.deepEqual(errors, []);
  },
);

test(
  "общие условия доски сохраняют выбранный кадр и не подменяют данные сценария и архива",
  { skip: !url },
  async (t) => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({
      viewport: { width: 1440, height: 980 },
    });
    page.setDefaultTimeout(18000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const id =
      app === "web"
        ? "screens/character-profile/view"
        : "components/button/primary";
    const card = { id, width: 1280, height: 800, side: "vue" };
    const board = {
      version: 1,
      app,
      title: "Общие условия",
      selected: "active",
      items: [
        { ...card, key: "active" },
        { ...card, key: "html", side: "html" },
        { ...card, key: "pinned", revision: "a".repeat(64) },
        { ...card, key: "deleted", id: "screens/unavailable/view" },
        ...(app === "web"
          ? [
              { ...card, key: "button", id: "components/button/primary" },
              {
                ...card,
                key: "step",
                id: "screens/character-profile/edit",
                side: "html",
                scenario: "rename-corrected",
                through: 2,
                origin: id,
              },
            ]
          : []),
      ],
    };
    const hash = new URLSearchParams({
      frame: id,
      board: JSON.stringify(board),
    });
    await page.goto(url + "#" + hash);
    const dialog = page.getByRole("dialog", { name: "Доска макетов" });
    const current = async () => {
      const link = await dialog
        .getByRole("link", { name: "Ссылка ↗" })
        .getAttribute("href");
      return parseBoard(
        new URLSearchParams(new URL(link!).hash.slice(1)).get("board")!,
        app,
      );
    };
    const cards = dialog.locator(".board__grid > li");
    const live = cards.first().frameLocator("iframe");
    const html = cards.nth(1).frameLocator("iframe");
    const settings = dialog.locator(".board__settings");
    const select = settings.getByLabel("Общая настройка кадров");
    const apply = settings.getByRole("button", { name: /Применить/u });
    const note = dialog.getByLabel("Заметка к кадру 1", { exact: true });
    await note.fill("Сохранить");
    if (app === "web") {
      await live.getByRole("button", { name: "Переименовать" }).click();
      await live.getByRole("textbox").fill("Несохранённое имя");
    }
    await settings.locator("summary").click();
    await select.selectOption("size:mobile");
    assert.match(await settings.innerText(), /3 — закреплена версия/u);
    assert.match(await settings.innerText(), /4 — кадр недоступен/u);
    await apply.click();
    assert.equal(await apply.isDisabled(), true);
    const resized = await current();
    assert.equal(resized.title, board.title);
    assert.equal(resized.selected, "active");
    assert.deepEqual(
      resized.items.map((entry) => entry.width),
      board.items.map(({ key }) =>
        key === "pinned" || key === "deleted" ? 1280 : 390,
      ),
    );
    assert.equal(
      await cards.first().locator("iframe").getAttribute("width"),
      "390",
    );
    if (app === "web") {
      assert.equal(
        await live.getByRole("textbox").inputValue(),
        "Несохранённое имя",
      );
      await select.selectOption("profile:workspace");
      assert.match(await settings.innerText(), /ввод сбросится/u);
      await apply.click();
      await live
        .locator('html[data-theme="ocean"][data-density="compact"]')
        .waitFor();
      await cards.nth(1).scrollIntoViewIfNeeded();
      await html
        .locator('html[data-theme="ocean"][data-density="compact"]')
        .waitFor();
      const option = select.locator('option[value^="fixture:"]').nth(1);
      const fixture = await option.getAttribute("value");
      const label = await option.innerText();
      assert.ok(fixture);
      const originalName = await live
        .getByRole("heading", { level: 1 })
        .innerText();
      await select.selectOption(fixture);
      assert.match(
        await settings.innerText(),
        /5 — набор данных не поддерживается/u,
      );
      assert.match(await settings.innerText(), /6 — данные заданы сценарием/u);
      await apply.click();
      const changed = await current();
      assert.equal(changed.selected, "active");
      assert.deepEqual(changed.items.slice(2, 4), board.items.slice(2, 4));
      for (const entry of changed.items.slice(0, 2)) {
        assert.equal(entry.profile, "workspace");
        assert.equal(entry.width, 1280);
        assert.equal(entry.fixture, fixture.slice("fixture:".length));
      }
      assert.ok(changed.items.slice(2).every((entry) => !entry.fixture));
      const nextName = await live
        .getByRole("heading", { level: 1 })
        .innerText();
      assert.notEqual(nextName, originalName);
      assert.equal(nextName, label);
      assert.ok(
        (await cards.first().locator("small").innerText()).includes(label),
      );
      await cards.nth(1).scrollIntoViewIfNeeded();
      await html
        .getByRole("heading", { name: nextName, exact: true })
        .waitFor();
      const href = await cards
        .first()
        .getByRole("link", { name: /Открыть/u })
        .getAttribute("href");
      assert.ok(href);
      const opened = await browser.newPage();
      await opened.goto(href);
      await opened
        .frameLocator('iframe[data-feedback-side="vue"]')
        .getByRole("heading", { name: label, exact: true })
        .waitFor();
      await opened.close();
    }
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await note.inputValue(), "Сохранить");
    assert.ok(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    assert.deepEqual(errors, []);
  },
);
