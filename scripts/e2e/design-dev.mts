import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { BrowserType, FrameLocator, Page } from "playwright";

import { activeDesignRevision, checkReceiptBrowser, installReceiptFixture } from "./design.mts";
import { withDesignMcp, type DesignMatch } from "./design-mcp.mts";
import { checkOrders } from "./design-orders.mts";
import { freePort, launch, ready, removeOwned, stop, type RunningProcess } from "./runtime.mts";

async function checkControls(page: Page) {
  await page
    .getByRole("navigation", { name: "Разделы витрины" })
    .getByRole("button", { name: "Компоненты" })
    .click();
  await page.getByRole("button", { name: "Кнопка", exact: true }).click();
  await page.getByText("Параметры и код", { exact: true }).click();
  const panel = page.locator(".playground details[open]");
  assert.ok(await panel.evaluate(el => parseFloat(getComputedStyle(el).paddingInlineStart) > 0));
  assert.equal(await panel.evaluate(el => getComputedStyle(el).borderTopStyle), "solid");

  const originalLabel = await page.getByLabel("label", { exact: true }).inputValue();
  assert.equal(originalLabel, "Действие");
  await page.getByLabel("label", { exact: true }).fill('Сохранить "имя"');
  await page
    .getByLabel("size", { exact: true })
    .selectOption({ label: "small" });
  await page
    .getByLabel("color", { exact: true })
    .selectOption({ label: "success" });
  await page.getByLabel("disabled", { exact: true }).check();
  await page.getByLabel("Слот side", { exact: true }).fill("Дополнительно");

  const preview = page.frameLocator(
    'iframe[title="Предпросмотр параметров: Button"]',
  );
  const button = preview.getByRole("button", { name: /Сохранить "имя"/ });
  await preview
    .locator('button[disabled][size="small"][color="success"]')
    .waitFor();
  assert.ok(await button.isDisabled());
  assert.equal(await button.getAttribute("size"), "small");
  assert.equal(await button.getAttribute("color"), "success");
  await button.filter({ hasText: "Дополнительно" }).waitFor();

  const code = await page.locator("pre code").textContent();
  assert.ok(code);
  assert.ok(code.includes('label="Сохранить &quot;имя&quot;"'));
  assert.ok(code.includes(':disabled="true"'));
  assert.ok(code.includes('<template #side>{{ "Дополнительно" }}</template>'));
  await page.getByRole("button", { name: "Скопировать Vue" }).click();
  await page.getByText("Скопировано", { exact: true }).waitFor();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  assert.equal(copied.replaceAll("\r\n", "\n"), code);

  await page.getByText("Матрица вариантов", { exact: true }).click();
  const grid = page.locator(".playground-matrix");
  await grid.getByText("Вариантов 54 из 72", { exact: true }).waitFor();
  assert.equal(await grid.locator("li").count(), 18);
  const matrixFrame = grid.locator('iframe[title="Матрица вариантов"]');
  const matrix = matrixFrame.contentFrame();
  const captions = new Set<string>();
  const next = grid.getByRole("button", { name: "Следующие варианты" });
  for (let index = 0; index < 5; index++) {
    const expected = await grid.getByRole("button", { name: /^Открыть /u }).first().innerText();
    await matrix.getByText(expected.slice("Открыть ".length), { exact: true }).waitFor();
    assert.equal(await matrixFrame.count(), 1);
    const labels = await matrix.locator("figcaption").allTextContents();
    assert.equal(labels.length, index === 4 ? 6 : 12);
    for (const label of labels) captions.add(label);
    assert.equal(await matrix.locator("figure button:disabled").count(), labels.length);
    assert.equal(await next.isDisabled(), index === 4);
    if (index < 4) await next.click();
  }
  assert.equal(captions.size, 54);

  await page.getByRole("button", { name: "Сбросить параметры" }).click();
  assert.equal(
    await page.getByLabel("label", { exact: true }).inputValue(),
    originalLabel,
  );

  await page.getByRole("button", { name: "Диалог", exact: true }).click();
  await page.getByText("Матрица вариантов", { exact: true }).click();
  const modalGrid = page.locator(".playground-matrix__grid");
  await modalGrid.scrollIntoViewIfNeeded();
  const figures = modalGrid.locator("figure");
  assert.equal(await figures.count(), 3);
  const dialog = (index: number) => figures.nth(index).frameLocator("iframe").getByRole("dialog");
  const first = dialog(0);
  const second = dialog(1);
  const third = dialog(2);
  // Каждый iframe при открытии диалога переводит фокус внутрь себя.
  await Promise.all([first.waitFor(), second.waitFor(), third.waitFor()]);
  await first.press("Escape");
  await first.waitFor({ state: "hidden" });
  assert.ok(await second.isVisible());
  assert.ok(await third.isVisible());
}

export async function smokeIndependentApplications(
  chromium: BrowserType,
  workspace: string,
  pnpm: string,
  front: (args: string[], step: string) => Promise<string>,
  signal: AbortSignal,
) {
  await front(["app:new", "billing", "--title", "Биллинг"], "billing-new");
  await front(["install", "--frozen-lockfile"], "billing-install");
  const browser = await chromium.launch({ headless: true });
  const servers: RunningProcess[] = [];
  try {
    const fixtures = await browser.newPage();
    const expected = { web: "Заказы веб-приложения", billing: "Заказы биллинга" };
    for (const app of ["web", "billing"] as const) {
      await checkOrders(fixtures, workspace, app, expected[app], front);
      await front(["design:implement", "--app", app, "orders", "--active-route", "none"], app + "-orders-implement");
    }
    assert.match(await readFile(join(workspace, "dist/design-artifacts/web/orders/prototypes/orders/v2/index.html"), "utf8"), /Заказы веб-приложения/u);
    const project = join(workspace, "applications/billing/opendesign");
    const component = ["--app", "billing", "order-total"];
    await front(["design:new", ...component, "--component", "--title", "Итого"], "total-new");
    const decision = join(project, "prototypes/order-total/DECISION.md");
    await writeFile(decision, (await readFile(decision, "utf8"))
      .replace("## Выбранный вариант", "## Выбранный вариант\nindex.html")
      .replace("## Причина выбора", "## Причина выбора\nСумма без подробностей заказа."));
    await front(["design:publish", ...component, "--title", "Итого"], "total-publish");
    await front(["design:implement", ...component, "--component"], "total-implement");
    await assert.rejects(() => front(["design:implement", ...component, "--component"], "total-duplicate"));
    await installReceiptFixture(project);
    await fixtures.close();
    const origins = new Map<string, string>();
    await Promise.all(["web", "billing"].map(async (app) => {
      const port = await freePort();
      const server = launch(process.execPath, [pnpm, "dev", "--app", app, "--host", "127.0.0.1", "--port", String(port)], {
        cwd: workspace,
        env: { CI: "true", NUXT_PUBLIC_API_PROVIDER: "mock" },
      });
      servers.push(server);
      const origin = `http://127.0.0.1:${port}`;
      origins.set(app, origin);
      await ready(origin, server, signal);
      // Nuxt инициализирует Vite витрины по первому запросу. До запуска двух
      // MCP дожидаемся каждого каталога отдельно от готовности самого SPA.
      await ready(origin + "/__opendesign/__design_project.json", server, signal);
    }));

    const sharedId = "screens/orders/default";
    await withDesignMcp(workspace, pnpm, "web", signal, async (webMcp) =>
      withDesignMcp(workspace, pnpm, "billing", signal, async (billingMcp) => {
        const tabs = await Promise.all(([["web", webMcp], ["billing", billingMcp]] as const).map(async ([app, mcp]) => {
          const spa = await browser.newPage();
          const catalog = await browser.newPage();
          const origin = origins.get(app)!;
          await spa.goto(origin);
          await spa.getByRole("heading", { level: 1 }).first().waitFor();
          const catalogUrl = new URL("/__opendesign/", origin);
          const response = await catalog.goto(catalogUrl.href);
          assert.ok(response?.ok());
          await catalog.getByRole("heading", { name: "Витрина интерфейсов" }).waitFor();
          const { id } = await (await catalog.request.get(new URL("__design_project.json", catalogUrl).href)).json();
          assert.equal(id, app);

          const match = await mcp.call<DesignMatch>("get_design", { id: sharedId });
          assert.equal(match.id, sharedId);
          assert.equal(new URL(match.url).origin, origin);
          await catalog.goto(match.url);
          for (const panel of ["comparison-html", "comparison-vue"]) {
            await catalog.frameLocator(`section[aria-labelledby="${panel}"] iframe`)
              .getByRole("heading", { name: expected[app], exact: true }).waitFor();
          }
          return catalog;
        }));

        const total = await billingMcp.call<DesignMatch>("get_design", { id: "components/order-total/default" });
        await tabs[1]!.goto(total.url);
        for (const panel of ["comparison-html", "comparison-vue"]) {
          await tabs[1]!.frameLocator(`section[aria-labelledby="${panel}"] iframe`)
            .getByText("Итого", { exact: true }).waitFor();
        }
        const search = { kind: "prototype", query: "receipt доставлено" };
        assert.deepEqual((await webMcp.call<{ matches: DesignMatch[] }>("search_design", search)).matches, []);
        const { matches } = await billingMcp.call<{ matches: DesignMatch[] }>("search_design", search);
        assert.equal(matches.length, 2);
        const receipt = matches.find(({ id }) => id.endsWith("/screen/received.html"));
        assert.ok(receipt);
        await checkReceiptBrowser(tabs[1]!, receipt.url);

        await withDesignMcp(workspace, pnpm, "billing", signal, async ({ call }) => {
          const result = await call<{ app: string; url?: string; hint: string }>("get_design", { id: sharedId });
          assert.equal(result.app, "billing");
          assert.equal(result.url, undefined, "MCP биллинга выдал ссылку на состояние веб-приложения.");
          assert.match(result.hint, /принадлежит другому проекту/u);
        }, ["--showcase-url", origins.get("web") + "/__opendesign/"]);
      }),
    );

    for (const app of ["web", "billing"]) {
      await front(["design:export", "--app", app], app + "-catalog-export");
      await readFile(join(workspace, "dist/design", app, "index.html"));
      const output = await activeDesignRevision(workspace, app);
      assert.deepEqual(JSON.parse(await readFile(join(output, "opendesign-build/__design_project.json"), "utf8")), { id: app });
    }

    const billing = join(workspace, "applications/billing");
    const descriptor = join(billing, "design/frames/OrdersScreen.frames.ts");
    const original = await readFile(descriptor, "utf8");
    try {
      assert.match(original, /prototypes\/orders\/v2\/index\.html/u);
      await writeFile(descriptor, original.replace("prototypes/orders/v2/index.html", "prototypes/orders/missing.html"));
      await assert.rejects(() => front(["design:export", "--app", "billing"], "billing-broken-pair"));
    } finally {
      await writeFile(descriptor, original);
    }
    await front(["design:export", "--app", "billing"], "billing-restored-pair");

    for (const server of servers) await stop(server);
    for (const file of [
      "opendesign/prototypes/orders",
      "screens/orders",
      "design/frames/OrdersScreen.frames.ts",
    ]) {
      removeOwned(billing, join(billing, file));
    }
    const manifestPath = join(billing, "opendesign/publish.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    delete manifest.artifacts.orders;
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
    await front(["design:export", "--app", "billing"], "billing-after-delete-export");
    const clean = await activeDesignRevision(workspace, "billing");
    assert.doesNotMatch(await readFile(join(clean, "opendesign-build/catalog-data.js"), "utf8"), /screens\/orders/u);
    await withDesignMcp(workspace, pnpm, "billing", signal, async ({ rpc }) => {
      const missing = await rpc<{ isError: boolean }>(
        "tools/call", { name: "get_design", arguments: { id: sharedId } },
      );
      assert.equal(missing.isError, true);
    });
    removeOwned(join(workspace, "applications"), billing);
    await front(["install", "--no-frozen-lockfile"], "billing-removed");
    await front(["install", "--frozen-lockfile"], "web-only-install");
    await front(["design:export"], "web-only-export");
    await readFile(join(workspace, "dist/design/web/latest/index.html"));
    return { origins: Object.fromEntries(origins), sharedId, sharedSlug: "orders", receipt: "billing", component: "components/order-total/default" };
  } finally {
    await Promise.all([browser.close(), ...servers.map(stop)]);
  }
}

export async function smokeRenamedApplication(
  chromium: BrowserType,
  workspace: string,
  pnpm: string,
  front: (args: string[], step: string) => Promise<string>,
  signal: AbortSignal,
) {
  const app = "storefront";
  const appDir = join(workspace, "applications", app);
  await rename(join(workspace, "applications/web"), appDir);
  for (const path of ["app", "design", "screens", "test", "opendesign/prototypes", "opendesign/opendesign-build", ".nuxt", ".output"]) {
    removeOwned(appDir, join(appDir, path));
  }
  const pkgPath = join(appDir, "package.json");
  const pkg = JSON.parse(await readFile(pkgPath, "utf8"));
  pkg.name = pkg.name.replace(/\/web$/u, "/" + app);
  await writeFile(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
  await writeFile(join(appDir, "design.config.ts"), 'export default { id: "storefront", title: "Витрина магазина" };\n');
  const manifestPath = join(appDir, "opendesign/publish.json");
  await writeFile(manifestPath, await readFile(join(workspace, "opendesign/publish.json")));
  await mkdir(join(appDir, "opendesign/prototypes"), { recursive: true });
  await mkdir(join(appDir, "app/pages"), { recursive: true });
  await writeFile(join(appDir, "app/pages/index.vue"), "<template><main><h1>Витрина магазина</h1></main></template>\n");
  await front(["install", "--no-frozen-lockfile"], "storefront-install");
  await front(["build", "--app", app], "storefront-build");
  await front(["check:design"], "storefront-check-design");
  await front(["--filter", "./packages/design-catalog", "test"], "storefront-infrastructure-tests");
  await front(["design:export", "--app", app], "storefront-design-system-export");
  const designSystem = await activeDesignRevision(workspace, app);
  const catalog = await readFile(join(designSystem, "opendesign-build/catalog-data.js"), "utf8");
  assert.match(catalog, /components\/button/u);
  assert.doesNotMatch(catalog, /screens\/characters|character-profile|prototypes\/receipt/u);
  await withDesignMcp(workspace, pnpm, app, signal, async ({ call }) => {
    const list = await call<{ matches: DesignMatch[] }>("search_design", { kind: "screen", query: "Персонажи" });
    assert.deepEqual(list.matches, []);
    const component = "components/button/primary";
    assert.equal((await call<DesignMatch>("get_design", { id: component })).id, component);
  });

  const browser = await chromium.launch({ headless: true });
  let server: RunningProcess | undefined;
  try {
    const page = await browser.newPage();
    const title = "Заказы магазина";
    await checkOrders(page, workspace, app, title, front);
    await front(["design:implement", "--app", app, "orders", "--active-route", "none"], "storefront-orders-implement");
    const screen = join(appDir, "screens/orders/OrdersScreen.vue");
    const source = await readFile(screen, "utf8");
    await writeFile(screen, source.replace("{{ title }}</h1>", '{{ title }}</h1>\n  <a href="/">В магазин</a>'));
    const artifact = join(appDir, "opendesign/prototypes/orders/v2/index.html");
    const html = await readFile(artifact, "utf8");
    await writeFile(artifact, html.replace("</h1>", '</h1><a href="/">В магазин</a>'));
    await writeFile(join(appDir, "app/pages/index.vue"), '<template><main><h1>Витрина магазина</h1><NuxtLink to="/orders">Заказы магазина</NuxtLink></main></template>\n');
    await writeFile(
      join(appDir, "app/pages/orders.vue"),
      `<script setup lang="ts">import OrdersScreen from "#screens/orders/OrdersScreen.vue";</script>
<template><OrdersScreen title="${title}" /></template>\n`,
    );
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    server = launch(process.execPath, [pnpm, "dev", "--app", app, "--host", "127.0.0.1", "--port", String(port)], {
      cwd: workspace, env: { CI: "true" },
    });
    await ready(origin, server, signal);
    await page.goto(origin);
    await page.getByRole("link", { name: title }).click();
    await page.getByRole("heading", { name: title, exact: true }).waitFor();
    await page.getByRole("link", { name: "В магазин" }).click();
    await page.getByRole("heading", { name: "Витрина магазина", exact: true }).waitFor();
    await page.goto(origin + "/__opendesign/");
    await page.getByRole("heading", { name: "Витрина интерфейсов" }).waitFor();
    await withDesignMcp(workspace, pnpm, app, signal, async ({ call }) => {
      const { matches } = await call<{ matches: DesignMatch[] }>("search_design", { query: title, kind: "screen" });
      assert.equal(matches.length, 1);
      const target = await call<DesignMatch>("get_design", { id: "screens/orders/default" });
      await page.goto(target.url);
      for (const panel of ["comparison-html", "comparison-vue"]) {
        const frame = page.frameLocator(`section[aria-labelledby="${panel}"] iframe`);
        await frame.getByRole("heading", { name: title, exact: true }).waitFor();
        assert.equal(await frame.getByRole("link", { name: "В магазин" }).getAttribute("href"), "/");
      }
    });
    await front(["check:design"], "storefront-orders-check");
    return { app, scope: pkg.name, screen: "screens/orders/default" };
  } finally {
    await Promise.all([browser.close(), stop(server)]);
  }
}

const copyText = "Профиль для проверки выделения";
const lastAction = "Последнее действие";
const longBody = Array.from(
  { length: 60 },
  (_, i) => `<p>Запись истории ${i + 1}</p>`,
).join("\n");

function longContent() {
  return `<p tabindex="0"><span style="display:inline-block">${copyText}</span></p>
  <button type="button" OPEN_DIALOG>Открыть длинный диалог</button>
  ${longBody}
  <button type="button">${lastAction}</button>`;
}

async function checkLongFrame(page: Page, frame: FrameLocator) {
  const marker = frame.getByText(copyText, { exact: true });
  const last = frame.getByRole("button", { name: lastAction });
  await marker.hover();
  const box = await marker.boundingBox();
  assert.ok(box);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, {
    clickCount: 3,
  });
  assert.equal(
    await marker.evaluate((element) =>
      element.ownerDocument.getSelection()?.toString().trim(),
    ),
    copyText,
  );
  await page.keyboard.press("Control+c");
  assert.equal(
    (await page.evaluate(() => navigator.clipboard.readText())).trim(),
    copyText,
  );

  await marker.click();
  await page.keyboard.press("Control+End");
  await frame.locator("body").evaluate((body) => {
    const view = body.ownerDocument.defaultView!;
    return new Promise<void>((resolve, reject) => {
      const expires = performance.now() + 2000;
      const inspect = () => {
        if (view.scrollY > 500) resolve();
        else if (performance.now() > expires)
          reject(new Error("Клавиатура не прокрутила содержимое"));
        else view.requestAnimationFrame(inspect);
      };
      inspect();
    });
  });
  await last.click();

  await marker.hover();
  await page.mouse.wheel(0, 10000);
  await frame.locator("body").evaluate((body) => {
    const view = body.ownerDocument.defaultView!;
    return new Promise<void>((resolve, reject) => {
      const expires = performance.now() + 2000;
      const inspect = () => {
        if (view.scrollY > 500) resolve();
        else if (performance.now() > expires)
          reject(new Error("Колесо мыши не прокрутило содержимое"));
        else view.requestAnimationFrame(inspect);
      };
      inspect();
    });
  });
  await last.click();

  await frame.getByRole("button", { name: "Открыть длинный диалог" }).click();
  const dialog = frame.getByRole("dialog", { name: "Длинный диалог" });
  await dialog.getByRole("button", { name: "Начало диалога" }).focus();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Tab");
  await dialog
    .getByRole("button", { name: "Последнее действие диалога" })
    .click();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
}

async function checkLongPreviews(page: Page, url: string, group: string) {
  for (const [width, height] of [
    [390, 844],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    const target = new URL(url);
    target.hash = new URLSearchParams({
      frame: group + "/a",
      device: width === 390 ? "mobile" : "desktop",
    }).toString();
    await page.goto(target.href);
    await checkLongFrame(page, page.frameLocator("#frame-preview"));
    await page.getByRole("button", { name: "Сравнить", exact: true }).click();
    for (const panel of ["comparison-html", "comparison-vue"]) {
      await checkLongFrame(
        page,
        page.frameLocator(`section[aria-labelledby="${panel}"] iframe`),
      );
    }
  }
}

function fixtureTemplate(title: string, componentsPackage: string) {
  return `<script setup lang="ts">
import { ref } from "vue";
import { Modal } from ${JSON.stringify(componentsPackage)};
const open = ref(false);
const props = defineProps<{ state: string }>();
const draft = ref(props.state === "a" ? "Исходное А" : "Исходное Б");
</script>

<template>
  <section>
    <h2>${title}</h2>
    <label>Черновик <input v-model="draft"></label>
    ${longContent().replace("OPEN_DIALOG", '@click="open = true"')}
    <Modal v-model:open="open" title="Длинный диалог">
      <button type="button">Начало диалога</button>
      ${longBody}
      <button type="button">Последнее действие диалога</button>
    </Modal>
  </section>
</template>
`;
}

export async function smokeDesignDev(
  chromium: BrowserType,
  workspace: string,
  signal?: AbortSignal,
) {
  const web = join(workspace, "applications", "web");
  const packageData: { name: string } = JSON.parse(
    await readFile(join(workspace, "packages/components/package.json"), "utf8"),
  );
  const engine = join(workspace, "packages/design-catalog");
  const require = createRequire(join(engine, "package.json"));
  const { createServer } = await import(
    pathToFileURL(require.resolve("vite")).href
  );
  const filename = "DevSmoke" + randomUUID().replaceAll("-", "");
  const base = join(web, "design", "frames", filename);
  const renderer = base + ".frame.vue";
  const descriptor = base + ".frames.ts";
  const draftComponent = join(web, "app", "components", filename + ".vue");
  const created: string[] = [];
  const browser = await chromium.launch({ headless: true });
  let closeServer: (() => Promise<void>) | undefined;
  const abort = () => {
    void browser.close();
  };
  signal?.addEventListener("abort", abort, { once: true });
  try {
    const server = await createServer({
      logLevel: "error",
      configFile: join(engine, "vite.config.ts"),
      server: { host: "127.0.0.1", port: 0 },
    });
    closeServer = () => server.close();
    await server.listen();
    const [url] = server.resolvedUrls?.local ?? [];
    assert.ok(url);
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      permissions: ["clipboard-read", "clipboard-write"],
    });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const artifact = await page.request.get(
      new URL(
        "__design__/opendesign-build/pages/prototypes/profile/v1/name-taken.html",
        url,
      ).href,
    );
    assert.ok(artifact.ok());
    const artifactHtml = await artifact.text();
    assert.match(artifactHtml, /class="layout__header"/u);
    assert.match(artifactHtml, /data-artifact-body/u);
    assert.match(artifactHtml, /id="name-instruction"/u);
    await page.goto(url);
    await writeFile(
      draftComponent,
      '<script setup lang="ts">withDefaults(defineProps<{ label?: string }>(), { label: "Без именованного фрейма" });</script><template><button type="button">{{ label }}</button></template>',
      { flag: "wx" },
    );
    created.push(draftComponent);
    await page.getByRole("link", { name: "Черновой предпросмотр" }).click();
    const component = page.getByLabel("Компонент", { exact: true });
    const open = page.getByRole("button", { name: "Открыть", exact: true });
    await component.selectOption(`../app/components/${filename}.vue`);
    await open.click();
    await page.getByRole("button", { name: "Без именованного фрейма" }).waitFor();
    await component.selectOption("../screens/characters/CharactersScreen.vue");
    await open.click();
    const missingData = page.getByRole("status");
    await missingData.filter({ hasText: "Обязательные свойства" }).waitFor();
    assert.match(await missingData.innerText(), /\bitems\b.*\bsearch\b.*\bopen\b/u);
    assert.equal(await page.locator("#preview").locator(":scope > *").count(), 0);
    await page.getByRole("link", { name: "Открыть каталог" }).click();
    await checkControls(page);

    const title = "Проверка обнаружения фрейма";
    const artifactName = `prototypes/${filename}.html`;
    const longArtifact = join(web, "opendesign", artifactName);
    await writeFile(
      longArtifact,
      `<!doctype html><html lang="ru"><head><meta charset="utf-8"><link rel="stylesheet" href="../design-system/tokens.css"></head>
      <body><!-- page-content --><main class="container">
      ${longContent().replace("OPEN_DIALOG", 'onclick="document.getElementsByTagName(&quot;dialog&quot;)[0].showModal()"')}
      <dialog class="modal__window" aria-label="Длинный диалог">
        <button type="button">Начало диалога</button>
        ${longBody}
        <button type="button">Последнее действие диалога</button>
      </dialog>
    </main></body></html>`,
      { flag: "wx" },
    );
    created.push(longArtifact);
    await writeFile(renderer, fixtureTemplate(title, packageData.name), {
      flag: "wx",
    });
    created.push(renderer);
    const descriptorSource = `export default {
  group: "components/${filename.toLowerCase()}",
  section: "components",
  title: "${title}",
  description: "Две независимые фикстуры",
  order: 999,
  states: { a: "Фикстура А", b: "Фикстура Б" },
  activeRoute: "/characters",
  artifactScenarios: { file: "${artifactName}", states: ["a", "b"] },
};\n`;
    await writeFile(descriptor, descriptorSource, { flag: "wx" });
    created.push(descriptor);

    await page
      .getByRole("navigation", { name: "Разделы витрины" })
      .getByRole("button", { name: "Компоненты" })
      .click();
    await page.getByRole("button", { name: title, exact: true }).click();
    const frame = page.frameLocator("#frame-preview");
    const draft = frame.getByRole("textbox", { name: "Черновик" });
    await frame.getByRole("heading", { name: title }).waitFor();
    assert.equal(await draft.inputValue(), "Исходное А");
    await draft.fill("Пользовательский ввод");

    // Обычное обновление шаблона сохраняет состояние компонента и текущий документ.
    const updatedTitle = "Шаблон обновлён через HMR";
    await writeFile(renderer, fixtureTemplate(updatedTitle, packageData.name));
    await frame.getByRole("heading", { name: updatedTitle }).waitFor();
    assert.equal(await draft.inputValue(), "Пользовательский ввод");

    const state = page.locator(".detail__controls select");
    const choose = async (target: string, expected: string) => {
      const [next] = await Promise.all([
        page.waitForEvent(
          "framenavigated",
          (navigated) =>
            new URL(navigated.url()).searchParams
              .get("frame")
              ?.endsWith("/" + target) === true,
        ),
        state.selectOption(target),
      ]);
      assert.equal(
        await next.getByRole("textbox", { name: "Черновик" }).inputValue(),
        expected,
      );
    };
    await choose("b", "Исходное Б");
    await draft.fill("Ввод другой фикстуры");
    await choose("a", "Исходное А");

    await checkLongPreviews(page, url, "components/" + filename.toLowerCase());
    const updatedArtifact = artifactName.replace(".html", "-updated.html");
    const updatedFile = join(web, "opendesign", updatedArtifact);
    const wrapped = (file: string) =>
      new URL("__design__/opendesign-build/pages/" + file + "?state=a", url).href;
    assert.equal(
      (await page.request.get(wrapped(updatedArtifact))).status(),
      404,
    );
    const heading = "Макет заменён без перезапуска";
    await writeFile(
      updatedFile,
      `<!doctype html><html lang="ru"><head><meta charset="utf-8"></head><body><!-- page-content --><main><h1>${heading}</h1></main></body></html>`,
      { flag: "wx" },
    );
    created.push(updatedFile);
    await writeFile(
      descriptor,
      descriptorSource.replace(artifactName, updatedArtifact),
    );
    const htmlPreview = page.frameLocator(
      'section[aria-labelledby="comparison-html"] iframe',
    );
    await htmlPreview.getByRole("heading", { name: heading }).waitFor();
    assert.equal((await page.request.get(wrapped(artifactName))).status(), 404);
    assert.deepEqual(errors, []);
    return {
      scrolling: true,
      matrix: 72,
      controls: true,
      earlyPreview: true,
      hmr: true,
      wrappedArtifacts: true,
      fixtures: "A → B → A",
    };
  } finally {
    signal?.removeEventListener("abort", abort);
    try {
      await Promise.all([browser.close(), closeServer?.()]);
    } finally {
      for (const file of created.reverse()) {
        await rm(file);
      }
    }
  }
}
