import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { BrowserType, FrameLocator, Page } from "playwright";

import { checkOrders } from "./design-orders.mts";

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
  const matrixFrame = page.locator(
    'iframe[title="Матрица вариантов: Button"]',
  );
  const matrix = matrixFrame.contentFrame();
  await matrix.locator("figure").first().waitFor();
  assert.equal(await matrixFrame.count(), 1);
  assert.equal(await matrix.locator("figure").count(), 72);
  assert.equal(await matrix.locator("figure button").count(), 54);
  assert.equal(await matrix.locator("figure p").count(), 18);
  const smallButton = matrix
    .locator("figure")
    .filter({ hasText: "default · small · primary" })
    .getByRole("button", { name: "Сохранить" });
  assert.equal(await smallButton.getAttribute("size"), "small");
  assert.equal(await smallButton.getAttribute("color"), "primary");

  await page.getByRole("button", { name: "Сбросить параметры" }).click();
  assert.equal(
    await page.getByLabel("label", { exact: true }).inputValue(),
    "Сохранить",
  );

  await page.getByRole("button", { name: "Диалог", exact: true }).click();
  await page.getByText("Матрица вариантов", { exact: true }).click();
  const dialogs = page.locator(".playground__matrix iframe");
  await dialogs.last().waitFor();
  assert.equal(await dialogs.count(), 3);
  const smallDialog = dialogs.nth(0).contentFrame().getByRole("dialog");
  const largeDialog = dialogs.nth(2).contentFrame().getByRole("dialog");
  await smallDialog.waitFor();
  await largeDialog.waitFor();
  await dialogs.nth(0).scrollIntoViewIfNeeded();
  await smallDialog.getByRole("button", { name: "Закрыть" }).click();
  await smallDialog.waitFor({ state: "hidden" });
  assert.ok(await largeDialog.isVisible());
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
  const require = createRequire(join(web, "package.json"));
  const { createServer } = await import(
    pathToFileURL(require.resolve("vite")).href
  );
  const filename = "DevSmoke" + randomUUID().replaceAll("-", "");
  const base = join(web, "app", "components", filename);
  const renderer = base + ".frame.vue";
  const descriptor = base + ".frames.ts";
  const draftComponent = base + ".vue";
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
      configFile: join(web, "design", "vite.config.ts"),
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
    await component.selectOption("../app/components/CharactersScreen.vue");
    await open.click();
    const missingData = page.getByRole("status");
    await missingData.filter({ hasText: "Обязательные свойства" }).waitFor();
    assert.match(await missingData.innerText(), /\bitems\b.*\bsearch\b.*\bopen\b/u);
    assert.equal(await page.locator("#preview").locator(":scope > *").count(), 0);
    await page.getByRole("link", { name: "Открыть каталог" }).click();
    await checkControls(page);

    const title = "Проверка обнаружения фрейма";
    const artifactName = `prototypes/${filename}.html`;
    const longArtifact = join(workspace, "opendesign", artifactName);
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
    const updatedFile = join(workspace, "opendesign", updatedArtifact);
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
    await checkOrders(page, workspace);

    assert.deepEqual(errors, []);
    return {
      scrolling: true,
      orders: true,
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
