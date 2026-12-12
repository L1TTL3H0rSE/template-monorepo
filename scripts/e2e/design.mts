import assert from "node:assert/strict";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import type { AxeBuilder } from "@axe-core/playwright";
import type { BrowserType, Page } from "playwright";
import { artifactPreviewHref, frameId, type CatalogSection, type DesignPublication } from "../../frontend/packages/design-catalog/src/model.ts";
import { analyzeDesignState, type AuditResult } from "../../frontend/packages/design-catalog/src/accessibility.mts";

type CharacterListState = { list: string; dialog: string };

const profile = "screens/character-profile/name-taken";
const field = "components/text-field/with-error";
const originalName = "Эйра Полуночная";
const takenName = "Аргус Филч";
const conflict = "Это имя уже занято. Введите другое.";
const viewports = [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
];

const types: Record<string, string> = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "application/javascript",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

export async function activeDesignRevision(workspace: string, app: string) {
  const output = join(workspace, "dist/design", app);
  const { latest } = JSON.parse(await readFile(join(output, "revisions.json"), "utf8"));
  assert.match(latest, /^[a-f0-9]{64}$/u);
  return join(output, "rev", latest);
}

async function staticServer(projectDir: string) {
  const root = resolve(projectDir);
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const path = decodeURIComponent(url.pathname)
      .replace(/^\/nested\/design(?=\/)/u, "")
      .replace(/^\//u, "");
    const file = resolve(root, path.endsWith("/") || !path ? path + "index.html" : path);
    const local = relative(root, file);
    if (isAbsolute(local) || local === ".." || local.startsWith(`..${sep}`)) {
      response.writeHead(404).end();
      return;
    }
    readFile(file).then(
      (body) => response.writeHead(200, {
        "Content-Type": types[extname(file)] ?? "application/octet-stream",
      }).end(body),
      () => response.writeHead(404).end(),
    );
  });
  await new Promise<void>((ready, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", ready);
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return { server, origin: `http://127.0.0.1:${address.port}` };
}

function below(root: string, file: string) {
  return new URL(file, root).href;
}

function frameUrl(root: string, id: string) {
  return below(root, `opendesign-build/frame.html?${new URLSearchParams({ frame: id })}`);
}

async function assertNameConflict(page: Page) {
  const input = page.getByRole("textbox", { name: "Имя персонажа" });
  const alert = page.getByRole("alert").filter({ hasText: conflict });
  const save = page.getByRole("button", { name: "Сохранить" });
  const rename = page.getByRole("button", { name: "Переименовать" });
  await alert.waitFor();
  assert.equal(await input.inputValue(), takenName);
  assert.equal(await input.getAttribute("aria-invalid"), "true");
  assert.ok(await save.isEnabled());
  assert.ok(await input.evaluate((field) => {
    const descriptions = field.getAttribute("aria-describedby")?.split(" ") ?? [];
    return descriptions.some((id) => document.getElementById(id)?.getAttribute("role") === "alert");
  }));
  await page.getByText("От 2 до 60 символов").waitFor();
}

async function assertProfileForm(page: Page, initial: string) {
  const input = page.getByRole("textbox", { name: "Имя персонажа" });
  if (initial === "view") {
    await page.getByRole("heading", { name: originalName }).waitFor();
    await page.getByRole("button", { name: "Переименовать" }).waitFor();
    return;
  }
  if (initial === "invalid") {
    await page.getByRole("alert").filter({ hasText: "Минимум 2 символа" }).waitFor();
    assert.equal(await input.inputValue(), "");
  }
  if (initial === "invalid-long") {
    await page.getByRole("alert").filter({ hasText: "Максимум 60 символов" }).waitFor();
    assert.equal((await input.inputValue()).length, 61);
  }
  await input.waitFor();
  await page.getByRole("button", { name: "Сохранить" }).waitFor();
}

async function assertCharacters(page: Page, { list, dialog }: CharacterListState) {
  const screen = page.locator(".characters");
  await screen.waitFor();
  const search = screen.locator('input[type="search"]');
  const expectedQuery = list === "search-results" ? "Кас" : list === "no-results" ? "Нет совпадений" : "";
  assert.equal(await search.inputValue(), expectedQuery);
  const cards = screen.locator(".character-card__name");
  if (list === "loading" || list === "error" || list === "empty" || list === "no-results") {
    const text = list === "loading" ? "Загружаем…" : list === "error" ? "Не удалось загрузить персонажей" : "Ничего не найдено.";
    await screen.getByText(text, { exact: true }).waitFor();
    assert.equal(await cards.count(), 0);
  } else {
    const names = [originalName, "Каспиан Верт", "Морвен из Пепельной Гряды"];
    const expected = list === "paginated" ? names.slice(0, 2) : list === "paginated-last" ? names.slice(2)
      : list === "paginated-middle" || list === "search-results" ? names.slice(1, 2) : names;
    assert.deepEqual((await cards.allTextContents()).map(name => name.trim()), expected);
  }
  if (list.startsWith("paginated")) {
    const label = list === "paginated" ? "1 / 2" : list === "paginated-middle" ? "2 / 3" : "2 / 2";
    await screen.getByText(label, { exact: true }).waitFor();
  }
  if (list === "remove-error") await screen.getByText("Не удалось удалить персонажа. Попробуйте ещё раз.", { exact: true }).filter({ visible: true }).waitFor();
  if (list === "removing") assert.equal(await screen.locator(".card button").first().getAttribute("aria-busy"), "true");
  const modal = page.getByRole("dialog");
  if (dialog === "closed") {
    assert.equal(await modal.count(), 0);
    return;
  }
  await modal.waitFor();
  const input = modal.getByRole("textbox", { name: "Имя" });
  const button = modal.getByRole("button", { name: "Создать" });
  assert.equal(await button.isDisabled(), dialog === "saving");
  if (dialog === "saving" || dialog === "create-failed") assert.equal(await input.inputValue(), "Ива");
  if (dialog === "invalid" || dialog === "invalid-long") {
    assert.equal(await input.getAttribute("aria-invalid"), "true");
    const long = dialog === "invalid-long";
    assert.equal((await input.inputValue()).length, long ? 61 : 0);
    if (long) {
      assert.ok(await input.evaluate(field => field.scrollLeft >= field.scrollWidth - field.clientWidth - 1),
        "При открытии длинного имени должен быть виден конец строки с курсором.");
    }
    await modal.getByRole("alert").filter({ hasText: long ? "Максимум 60 символов" : "Минимум 2 символа" }).waitFor();
  }
  if (dialog === "create-failed") await modal.getByRole("alert").filter({ hasText: "Не удалось создать персонажа" }).waitFor();
}

async function componentContent(page: Page, id: string) {
  if (id === "components/avatar/broken-image") {
    await page.locator(".avatar__fallback:visible").waitFor();
  }
  const dialog = page.getByRole("dialog");
  const scope = await dialog.count() ? dialog : page.getByRole("main");
  const actions = scope.getByRole("button").or(scope.getByRole("link"))
    .or(scope.getByRole("textbox")).or(scope.getByRole("searchbox"));
  const controls = [];
  for (const control of await actions.all()) {
    const snapshot = await control.ariaSnapshot();
    const href = await control.evaluate(node =>
      node instanceof HTMLAnchorElement && node.hasAttribute("href") ? node.href : null);
    // Пути в исходниках могут быть относительными. Пользователь должен попасть на один адрес.
    controls.push({ content: snapshot.split("\n").filter(line => !line.trimStart().startsWith("- /url:")).join("\n"), href });
  }
  return { text: (await scope.innerText()).replace(/\s+/gu, " ").trim(), controls };
}

async function assertPair(page: Page, id: string, side: "vue" | "html", characterStates: Record<string, CharacterListState>) {
  if (id === profile) {
    await assertNameConflict(page);
    return;
  }
  if (id.startsWith("screens/characters/")) {
    if (side === "vue") assert.equal(await page.locator(".characters").getAttribute("data-design-screen"), id);
    const state = characterStates[id.slice("screens/characters/".length)];
    assert.ok(state, id);
    return assertCharacters(page, state);
  }
  if (id === "components/button/links") {
    const disabled = page.getByRole("link", { name: "Недоступная ссылка" });
    assert.equal(await disabled.getAttribute("aria-disabled"), "true");
    assert.equal(await disabled.getAttribute("href"), null);
    assert.equal(
      await page.getByRole("link", { name: "Внешняя ссылка" }).getAttribute("href"),
      "https://example.com",
    );
    await page.getByRole("link", { name: "Персонажи", exact: true }).click();
    await page.getByRole("heading", { name: "Персонажи", exact: true }).waitFor();
    return;
  }
  if (id === field || id === "components/text-field/profile-name-taken") {
    const input = page.getByRole("textbox", { name: id === field ? "Имя" : "Имя персонажа" });
    const error = id === field ? "Минимум 2 символа" : conflict;
    const alert = page.getByRole("alert").filter({ hasText: error });
    await alert.waitFor();
    assert.equal(await input.getAttribute("aria-invalid"), "true");
    if (id !== field) {
      assert.equal(await input.inputValue(), takenName);
      await page.getByText("От 2 до 60 символов").waitFor();
    }
    await input.fill("Ива Северная");
    await alert.waitFor({ state: "hidden" });
    assert.equal(await input.getAttribute("aria-invalid"), null);
    await page.getByText("От 2 до 60 символов").waitFor();
    return;
  }
  if (id === "screens/home/default") {
    await page.getByRole("heading", { name: "Шаблон проекта" }).waitFor();
    await page.getByText("Открыть пример", { exact: true }).click();
    await page.getByRole("heading", { name: "Персонажи", exact: true }).waitFor();
    return;
  }
  if (id.startsWith("screens/error/")) {
    await page.getByRole("heading", { name: id.endsWith("404") ? "404" : "500" }).waitFor();
    await page.getByText("На главную", { exact: true }).click();
    await page.getByRole("heading", { name: "Шаблон проекта" }).waitFor();
    return;
  }
  if (id === "components/card/with-action") {
    await page.getByRole("button", { name: "Выполнить действие" }).click();
    await page.getByRole("status").filter({ hasText: "Выполнено: 1" }).waitFor();
    return;
  }
  if (id.startsWith("components/modal/")) {
    const modal = page.getByRole("dialog");
    await modal.getByRole("button", { name: "Отмена" }).click();
    await modal.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "Открыть" }).click();
    await modal.waitFor();
    await page.keyboard.press("Escape");
    await modal.waitFor({ state: "hidden" });
    return;
  }
  if (!id.startsWith("screens/character-profile/")) return;
  const state = id.split("/").at(-1)!;
  if (state === "page-loading") {
    await page.getByRole("status").filter({ hasText: "Загружаем…" }).waitFor();
  } else if (state === "page-error") {
    await page.getByRole("alert").filter({ hasText: "Не удалось загрузить персонажа" }).waitFor();
    await page.getByText("Повторить", { exact: true }).waitFor();
  } else if (state === "saving") {
    const save = page.getByRole("button", { name: "Сохранить" });
    assert.equal(await save.getAttribute("aria-busy"), "true");
    assert.ok(await save.isDisabled());
    assert.ok(await page.getByRole("textbox", { name: "Имя персонажа" }).isDisabled());
  } else {
    assert.ok(["view", "edit", "invalid", "invalid-long"].includes(state), id);
    await assertProfileForm(page, state);
  }
}

async function compareAtViewport(page: Page, root: string, id: string, device: string, mode: string) {
  const hash = new URLSearchParams({ frame: id, compare: "1", device, mode });
  await page.goto(below(root, `opendesign-build/index.html#${hash}`));
  const dimensions = device === "mobile" ? [390, 844] : [1280, 800];
  for (const _ of [1, 2]) {
    const panes = page.locator(".preview__comparison iframe");
    await panes.nth(1).waitFor();
    assert.equal(await panes.count(), 2);
    const headerHeights: number[] = [];
    for (const pane of await panes.all()) {
      const doc = pane.contentFrame();
      const body = doc.locator("body");
      await body.waitFor();
      assert.deepEqual(await body.evaluate(() => [innerWidth, innerHeight]), dimensions);
      if (id.startsWith("screens/")) {
        const height = await doc.getByRole("banner").evaluate(header => header.getBoundingClientRect().height);
        headerHeights.push(height);
      }
    }
    if (headerHeights.length) {
      assert.equal(headerHeights[0], headerHeights[1], "HTML и Vue должны использовать одну шапку.");
    }
    assert.equal(await page.getByRole("button", { name: "Сравнить" }).getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator("select:has(option[value='overlay'])").inputValue(), mode);
    await page.reload();
  }
}

async function checkPublishedBoard(page: Page, root: string) {
  await page.goto(root + "#frame=screens/characters/list&profile=reading&compare=1");
  await page.getByRole("button", { name: "Доска", exact: true }).click();
  const cards = page.locator(".board__grid > li iframe");
  await cards.nth(1).waitFor();
  assert.equal(await cards.count(), 2);
  assert.equal(await page.getByRole("button", { name: "Новый макет" }).count(), 0);
  const html = cards.first();
  assert.equal(await html.getAttribute("sandbox"), "allow-scripts allow-forms");
  const url = new URL((await html.getAttribute("src"))!, root);
  assert.match(url.pathname, /\.od-board\.html$/u);
  const raw = url.href.replace(".od-board.html", ".html");
  const canonical = await page.request.get(raw);
  const display = await page.request.get(url.href);
  assert.ok(canonical.ok() && display.ok());
  assert.notEqual(await canonical.text(), await display.text());
  for (const card of [html, cards.nth(1)]) {
    const doc = card.contentFrame().locator('html[data-design-profile="reading"]');
    await doc.getByRole("heading", { name: "Персонажи", exact: true }).waitFor();
    assert.deepEqual(await doc.evaluate((el) =>
      [getComputedStyle(el).fontSize, el.scrollWidth, el.clientWidth]), ["20px", 390, 390]);
  }
  assert.equal(await page.locator(".appearance-warning").count(), 0);
  await page.keyboard.press("Escape");
  await page.getByRole("dialog", { name: "Доска макетов" }).waitFor({ state: "hidden" });
}

export async function smokeDemoDesign(
  chromium: BrowserType,
  workspace: string,
  axe: typeof AxeBuilder,
  output: string,
  signal?: AbortSignal,
) {
  const scenarios = join(workspace, "applications/web/opendesign/prototypes/characters/v2/scenarios.ts");
  const { characterListStates } = await import(pathToFileURL(scenarios).href) as {
    characterListStates: Record<string, CharacterListState>;
  };
  const { server, origin } = await staticServer(await activeDesignRevision(workspace, "web"));
  const browser = await chromium.launch({ headless: true });
  const abort = () => { void browser.close(); };
  signal?.addEventListener("abort", abort, { once: true });
  try {
    await mkdir(output, { recursive: true });
    const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("response", response => {
      if (response.status() >= 400 && new URL(response.url()).pathname !== "/favicon.ico") {
        errors.push(`${response.status()} ${response.url()}`);
      }
    });
    const root = origin + "/";
    const nested = origin + "/nested/design/";
    const frame = (id: string) => frameUrl(root, id);
    const preview = page.frameLocator("#frame-preview");
    await page.goto(root);
    await preview.getByRole("heading", { name: "Персонажи", exact: true }).waitFor();
    const search = page.getByRole("searchbox", { name: "Поиск по состояниям" });
    await search.fill("несуществующее состояние");
    await page.getByText("Состояний не найдено", { exact: true }).waitFor();
    await search.press("Escape");
    assert.equal(await search.inputValue(), "");
    await checkPublishedBoard(page, nested);
    const cases = [
      { id: profile, alert: conflict },
      { id: field, alert: "Минимум 2 символа" },
    ];
    for (const [site, size, mode] of [[root, "desktop", "overlay"], [nested, "mobile", "wipe"]] as const) {
      for (const scenario of cases) {
        await compareAtViewport(page, site, scenario.id, size, mode);
        for (const pane of await page.locator(".preview__comparison iframe").all()) {
          await pane.contentFrame().getByRole("alert").filter({ hasText: scenario.alert }).waitFor();
        }
      }
    }

    const alternateProfile = new URLSearchParams({
      frame: "screens/character-profile/view",
      fixture: "22222222-2222-2222-2222-222222222222",
      compare: "1",
    });
    await page.goto(root + "#" + alternateProfile);
    const comparisonFrames = page.locator(".preview__comparison iframe");
    await comparisonFrames.nth(1).waitFor({ state: "attached" });
    for (const pane of await comparisonFrames.all()) {
      await pane.contentFrame().getByRole("heading", { name: "Каспиан Верт", exact: true }).waitFor();
    }
    alternateProfile.set("fixture", "unknown-fixture");
    await page.goto(root + "#" + alternateProfile);
    await comparisonFrames.first().waitFor({ state: "detached" });
    assert.equal(await comparisonFrames.count(), 0);
    await page.getByRole("button", { name: "Сравнить на эталонных данных" }).click();
    await comparisonFrames.nth(1).waitFor({ state: "attached" });
    for (const panel of await comparisonFrames.all()) {
      await panel.contentFrame().getByRole("heading", { name: originalName, exact: true }).waitFor();
    }

    await page.goto(root + "#frame=unknown");
    await page.getByRole("heading", { name: "Фрейм не найден или устарел" }).waitFor();
    assert.equal(new URL(page.url()).hash, "#frame=unknown");
    await page.getByRole("button", { name: "Перейти в каталог" }).click();
    await preview.getByRole("heading", { name: "Персонажи", exact: true }).waitFor();

    const catalogSections = await page.evaluate(() =>
      (window as Window & { openDesignCatalog?: { sections: CatalogSection[] } })
        .openDesignCatalog?.sections,
    );
    assert.ok(catalogSections, "Не загружен каталог OpenDesign.");
    const catalogFrames = catalogSections.flatMap(section =>
      section.items.flatMap(item => Object.entries(item.frames).flatMap(([key, file]) => {
        const id = frameId(file);
        return id ? [{ id, artifact: artifactPreviewHref(item, key), section: section.id }] : [];
      })),
    );
    const accessibility: AuditResult[] = [];
    for (const { id: file } of catalogFrames) {
      await page.goto(frame(file));
      await page.locator("#frame > *").first().waitFor({ state: "attached" });
      await page.waitForFunction(() => {
        const content = document.querySelector("#frame main");
        return !content || content.childElementCount > 0;
      });
      assert.equal(await page.getByRole("heading", { name: "Фрейм недоступен" }).count(), 0, file);
      assert.ok(await page.locator("body").evaluate(el => getComputedStyle(el).getPropertyValue("--spacing-06").trim()), file);
      const results = await analyzeDesignState(axe, page, { id: file, side: "vue" });
      if (results.violations.length) {
        accessibility.push(results);
      }
    }
    assert.deepEqual(accessibility, [], "Нарушения доступности во Vue-фреймах.");

    const pairs = catalogFrames.flatMap(({ id, artifact }) =>
      artifact ? [{ id, artifact }] : [],
    );
    const required = catalogFrames.filter(({ section }) => section === "screens" || section === "components");
    assert.deepEqual(required.filter(({ artifact }) => !artifact).map(({ id }) => id), [], "У состояния отсутствует HTML-макет");
    assert.deepEqual(catalogFrames.filter(({ id }) => id.startsWith("screens/characters/")).map(({ id }) => id.slice("screens/characters/".length)).sort(),
      Object.keys(characterListStates).sort(), "Каталог должен покрывать сценарии из утверждённого артефакта");
    assert.equal(Object.keys(characterListStates).length, 11 * 6);
    assert.deepEqual(
      catalogFrames.filter(({ id }) => id.startsWith("screens/character-profile/"))
        .map(({ id }) => id.split("/").at(-1)).sort(),
      ["edit", "invalid", "invalid-long", "name-taken", "page-error", "page-loading", "saving", "view"],
    );
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      for (const pair of pairs) {
        let fieldSnapshot: Buffer | undefined;
        const profileBounds = [];
        const content = [];
        for (const [side, url] of [["vue", frame(pair.id)], ["html", below(root, pair.artifact)]] as const) {
          await page.goto(url);
          await page.mouse.move(0, 0);
          await page.locator("main > *").first().waitFor({ state: "attached" }).catch((cause) => {
            throw new Error(`Нет содержимого у ${pair.id} · ${side}: ${url}`, { cause });
          });
          await page.evaluate(() => document.fonts.ready);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), url);
          const filename = pair.id.replaceAll("/", "-") + `-${side}-${viewport.width}.png`;
          const snapshot = await page.screenshot({
            path: join(output, filename),
            fullPage: true,
            animations: "disabled",
          });
          if (pair.id === profile) {
            const bounds = await page.getByRole("textbox", { name: "Имя персонажа" }).boundingBox();
            assert.ok(bounds);
            profileBounds.push(bounds);
          }
          if (pair.id === field) {
            if (fieldSnapshot) {
              assert.ok(fieldSnapshot.equals(snapshot), `Поле с ошибкой изменилось только на одной стороне (${viewport.width}px).`);
            } else {
              fieldSnapshot = snapshot;
            }
          }
          const results = await analyzeDesignState(axe, page, { id: pair.id, side });
          assert.deepEqual(results.violations, [], url);
          if (pair.id.startsWith("components/")) content.push(await componentContent(page, pair.id));
          await assertPair(page, pair.id, side, characterListStates).catch((cause) => {
            throw new Error(`${pair.id} · ${side} · ${viewport.width}px · ${String(cause)}`, { cause });
          });
        }
        if (pair.id === profile) {
          assert.deepEqual(profileBounds[0], profileBounds[1], `Геометрия формы профиля расходится на ${viewport.width}px.`);
        }
        if (content.length) assert.deepEqual(content[0], content[1], `Текст или доступные действия расходятся: ${pair.id} · ${viewport.width}px`);
      }
    }

    await page.goto(frame("components/button/async-click"));
    await page.getByRole("button", { name: "Сохранить" }).click();
    await page.locator("button[is-loading]").waitFor();
    await page.locator("button[is-loading]").waitFor({ state: "detached" });
    await page.goto(frame("components/button/links"));
    const external = page.getByRole("link", { name: "Внешняя ссылка" });
    assert.equal(await external.getAttribute("href"), "https://example.com");
    const disabled = page.getByRole("link", { name: "Недоступная ссылка" });
    assert.equal(await disabled.getAttribute("aria-disabled"), "true");
    assert.equal(await disabled.getAttribute("href"), null);
    await page.getByRole("link", { name: "Персонажи", exact: true }).click();
    await page.getByRole("link", { name: "Каспиан Верт", exact: true }).click();
    await page.getByRole("heading", { name: "Каспиан Верт", exact: true }).waitFor();
    assert.ok(new URL(page.url()).searchParams.get("fixture"));

    await page.goto(frame("screens/character-profile/saving"));
    const saving = page.getByRole("button", { name: "Сохранить" });
    await saving.waitFor();
    assert.equal(await saving.getAttribute("aria-busy"), "true");
    assert.ok(await saving.isDisabled());
    await page.goto(frame("screens/character-profile/page-loading"));
    await page.getByRole("status").filter({ hasText: "Загружаем…" }).waitFor();
    await page.goto(frame("screens/character-profile/page-error"));
    await page.getByRole("alert").filter({ hasText: "Не удалось загрузить персонажа" }).waitFor();
    assert.deepEqual(errors, []);
    return { frames: catalogFrames.length, snapshots: viewports.length * pairs.length * 2 };
  } finally {
    signal?.removeEventListener("abort", abort);
    await browser.close();
    server.close();
  }
}

export async function installReceiptFixture(project: string) {
  const states = {
    "queued-screen": "v1/screen/queued.html",
    "received-screen": "v1/screen/received.html",
    "queued-component": "v1/component/queued.html",
    "received-component": "v1/component/received.html",
  };
  await cp(new URL("./fixtures/receipt/", import.meta.url), join(project, "prototypes/receipt"), {
    recursive: true,
    force: false,
    errorOnExist: true,
  });
  const manifestPath = join(project, "publish.json");
  const manifest: DesignPublication = JSON.parse(await readFile(manifestPath, "utf8"));
  manifest.artifacts.receipt = {
    entry: "index.html",
    files: ["v1/style.css", "v1/receipt.js", ...Object.values(states)],
    version: "v1",
    title: "Отметка прибытия",
    states,
    labels: {
      "queued-screen": "Экран в очереди",
      "received-screen": "Экран доставлено",
      "queued-component": "Компонент в очереди",
      "received-component": "Компонент доставлено",
    },
  };
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
}

export async function checkReceiptBrowser(page: Page, url: string) {
  await page.goto(url);
  const preview = page.frameLocator("#frame-preview");
  await preview.getByText("Доставлено", { exact: true }).waitFor();
  await preview.getByRole("button", { name: "Повторить сценарий" }).click();
  await preview.getByText("В очереди", { exact: true }).waitFor();
  await preview.getByRole("button", { name: "Восстановить связь" }).click();
  await preview.getByText("Доставлено", { exact: true }).waitFor();
}
