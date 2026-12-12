import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import type { BrowserType, Locator, Page } from "playwright";

import { launch, stop } from "./runtime.mts";

interface RpcResponse {
  jsonrpc: "2.0";
  id: number;
  result?: unknown;
  error?: unknown;
}

export interface DesignMatch {
  id: string;
  kind: string;
  title: string;
  url: string;
}
type DesignAudit = {
  id: string;
  side: "html" | "vue";
  violations: { rule: string; targets: { element: string }[] }[];
};
type DesignUsage = {
  imports: { basis: string; file: string; binding: string }[];
  artifacts: { basis: string; states: string[] }[];
};

async function modalMetrics(dialog: Locator) {
  return dialog.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    return {
      width: innerWidth, height: innerHeight,
      box: { x: box.x, y: box.y, width: box.width, height: box.height },
      maxWidth: style.maxWidth,
      token: style.getPropertyValue("--modal-width-medium").trim(),
      overflow: node.scrollWidth > node.clientWidth,
      title: node.querySelector(".modal__title")?.textContent?.trim(),
      body: node.querySelector(".modal__body")?.textContent?.trim(),
      actions: [...node.querySelectorAll("footer button")].map((button) => button.textContent?.trim()),
    };
  });
}

export async function smokeModalSandbox(page: Page, html: string, preview?: string) {
  const requests: string[] = [];
  const samples: Awaited<ReturnType<typeof modalMetrics>>[] = [];
  const onRequest = (request: { url(): string }) => requests.push(request.url());
  page.on("request", onRequest);
  try {
    await page.setContent('<iframe title="OpenDesign Modal" sandbox="allow-scripts" height="400" width="600"></iframe>');
    await page.evaluate((source) => {
      const frame = document.querySelector("iframe")!;
      window.addEventListener("message", (event) => {
        if (event.source !== frame.contentWindow) return;
        if (event.data.method === "ui/initialize") {
          frame.contentWindow!.postMessage({
            jsonrpc: "2.0",
            id: event.data.id,
            result: {
              protocolVersion: "2026-01-26",
              hostInfo: { name: "template-verification", version: "1" },
              hostCapabilities: {},
            },
          }, "*");
        }
        if (event.data.method === "ui/notifications/initialized") {
          frame.dataset.initialized = "true";
        }
      });
      frame.srcdoc = source.replace("<head>", `<head>
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'">`);
    }, html);
    await page.locator("iframe[data-initialized]").waitFor();
    const app = page.frameLocator("iframe");
    const dialog = app.getByRole("dialog", { name: "Удалить персонажа?" });
    await dialog.waitFor();
    for (const [width, height] of [[1280, 800], [600, 400], [390, 844]] as const) {
      await page.locator("iframe").evaluate((frame, size) => {
        frame.setAttribute("width", String(size.width));
        frame.setAttribute("height", String(size.height));
      }, { width, height });
      const sample = await modalMetrics(dialog);
      assert.equal(sample.width, width);
      assert.equal(sample.height, height);
      assert.equal(sample.token, "32rem");
      if (width === 1280) assert.equal(sample.maxWidth, "512px");
      assert.equal(sample.box.width, width === 1280 ? 512 : width - 16);
      assert.equal(sample.box.x, (width - sample.box.width) / 2);
      assert.ok(sample.box.y >= 0 && sample.box.y + sample.box.height <= height);
      assert.equal(sample.overflow, false);
      assert.equal(sample.title, "Удалить персонажа?");
      assert.equal(sample.body, "Действие необратимо.");
      assert.deepEqual(sample.actions, ["Отмена", "Удалить"]);
      samples.push(sample);
    }
    assert.equal(await dialog.evaluate(() => {
      try {
        void parent.document;
        return false;
      } catch {
        return true;
      }
    }), true);
    await dialog.getByRole("button", { name: "Закрыть" }).click();
    await dialog.waitFor({ state: "hidden" });
    await app.getByRole("button", { name: "Открыть" }).click();
    await dialog.waitFor();
    await dialog.getByRole("button", { name: "Отмена" }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(requests, []);
  } finally {
    page.off("request", onRequest);
  }
  if (!preview) return;
  for (const expected of samples) {
    const url: URL = new URL(preview);
    const params = new URLSearchParams(url.hash.slice(1));
    params.set("device", expected.width + "x" + expected.height);
    url.hash = params.toString();
    await page.goto("about:blank");
    const response = await page.goto(url.href);
    assert.ok(response?.ok(), `Nuxt не открыл ${url.href}`);
    for (const side of ["html", "vue"]) {
      const dialog = page.frameLocator(`section[aria-labelledby="comparison-${side}"] iframe`)
        .getByRole("dialog", { name: "Удалить персонажа?" });
      await dialog.waitFor();
      assert.deepEqual(await modalMetrics(dialog), expected);
    }
  }
}

export async function withDesignMcp<T>(
  workspace: string,
  pnpm: string,
  app: string,
  signal: AbortSignal,
  run: (client: {
    rpc: <R>(method: string, params?: object) => Promise<R>;
    call: <R>(name: string, args: object) => Promise<R>;
    handshake: { protocolVersion: string; serverInfo: { name: string } };
    tools: { name: string }[];
  }) => Promise<T>,
  extra: string[] = [],
) {
  const proc = launch(process.execPath, [pnpm, "--silent", "run", "design:mcp", "--app", app, ...extra], {
    cwd: workspace,
    env: { CI: "true" },
    stdin: "pipe",
  });
  const { stdin, stdout } = proc.child;
  assert.ok(stdin && stdout);
  const reader = createInterface({ input: stdout, crlfDelay: Infinity });
  const lines = reader[Symbol.asyncIterator]();
  const abort = () => reader.close();
  signal.addEventListener("abort", abort, { once: true });

  let id = 0;
  const send = (method: string, params?: object, requestId?: number) => {
    stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params, id: requestId }) + "\n");
  };
  async function rpc<T>(method: string, params?: object) {
    signal.throwIfAborted();
    const requestId = ++id;
    send(method, params, requestId);
    const timer = new AbortController();
    try {
      const { value, done } = await Promise.race([
        lines.next(),
        delay(45_000, undefined, { signal: timer.signal }).then(() => {
          throw new Error(`MCP не ответил на ${method}`);
        }),
      ]);
      signal.throwIfAborted();
      assert.ok(!done, `MCP закрыл stdout на ${method}`);
      const message: RpcResponse = JSON.parse(value);
      assert.equal(message.jsonrpc, "2.0");
      assert.equal(message.id, requestId);
      assert.ok(!message.error, JSON.stringify(message.error));
      return message.result as T;
    } finally {
      timer.abort();
    }
  }
  async function call<T>(name: string, args: object) {
    const result = await rpc<{ isError?: boolean; content: { type: string; text: string }[] }>(
      "tools/call", { name, arguments: args },
    );
    assert.ok(!result.isError, JSON.stringify(result.content));
    const [content] = result.content;
    assert.equal(content?.type, "text");
    return JSON.parse(content.text) as T;
  }
  try {
    const handshake = await rpc<{ protocolVersion: string; serverInfo: { name: string } }>(
      "initialize",
      { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "template-verification", version: "1.0.0" } },
    );
    assert.ok(handshake.protocolVersion);
    assert.ok(handshake.serverInfo.name);
    send("notifications/initialized");
    const { tools } = await rpc<{ tools: { name: string }[] }>("tools/list");
    return await run({ rpc, call, handshake, tools });
  } finally {
    signal.removeEventListener("abort", abort);
    reader.close();
    await stop(proc);
  }
}

export async function smokeDesignMcp(
  chromium: BrowserType,
  workspace: string,
  pnpm: string,
  origin: string,
  signal: AbortSignal,
) {
  const showcase = new URL("/__opendesign/", origin).href;
  const state = "consumer-" + randomUUID();
  const frameId = "components/text-field/" + state;
  const title = "Ввод кода " + state;
  const label = "Код орхидеи";
  const artifact = "design-system/frames/text-field.html";
  const component = "packages/components/design/frames/TextField";
  const originals = new Map<string, string>();
  const restored = async () => {
    for (const [file, content] of originals) {
      await writeFile(file, content);
    }
  };
  let browser: Awaited<ReturnType<BrowserType["launch"]>> | undefined;
  async function edit(relative: string, anchor: string, replacement: string) {
    const path = join(workspace, relative);
    const source = await readFile(path, "utf8");
    assert.ok(source.includes(anchor), `Не найдена точка вставки: ${relative}`);
    originals.set(path, source);
    await writeFile(path, source.replace(anchor, replacement));
  }

  return withDesignMcp(workspace, pnpm, "web", signal, async ({ rpc, call, handshake, tools }) => {
    try {
      for (const name of ["search_design", "get_design", "verify_design"]) {
        assert.ok(tools.some((tool) => tool.name === name), `MCP не объявил ${name}`);
      }
      const search = () => call<{ matches: DesignMatch[] }>("search_design", { query: state, kind: "state" });
      assert.deepEqual((await search()).matches, []);
      const baselineId = "components/text-field/default";
      type LocalMatch = DesignMatch & { provenance: { source: string; worktree: string } };
      const baseline = await call<LocalMatch>("get_design", { id: baselineId });
      assert.equal(baseline.id, baselineId);
      const { used_by: buttonUsage } = await call<{ used_by: DesignUsage }>("used_by", { id: "components/button" });
      assert.ok(buttonUsage.imports.some(({ basis, file }) =>
        basis === "vue-import" && file === "applications/web/screens/characters/components/CharacterCard.vue",
      ));
      assert.ok(buttonUsage.artifacts.some(({ basis, states }) =>
        basis === "html-pair" && states.includes("components/card/character"),
      ));
      const { used_by: badgeUsage } = await call<{ used_by: DesignUsage }>("get_design", { id: "components/badge" });
      assert.ok(badgeUsage.imports.some(({ file, binding }) =>
        file.endsWith("/CharacterProfileScreen.vue") && binding === "StatusBadge",
      ));
      assert.ok(badgeUsage.artifacts.some(({ states }) => states.includes("screens/character-profile/page-error")));
      browser = await chromium.launch({ headless: true });
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      context.setDefaultTimeout(30_000);
      const modalPage = await context.newPage();
      const modalPreview = await call<DesignMatch>("preview_modal", {});
      assert.equal(modalPreview.id, "components/modal/default");
      const { contents: [resource] } = await rpc<{ contents: { mimeType: string; text: string }[] }>(
        "resources/read", { uri: "ui://opendesign/modal.html" },
      );
      assert.ok(resource, "MCP должен вернуть HTML-ресурс модалки");
      assert.equal(resource.mimeType, "text/html;profile=mcp-app");
      await smokeModalSandbox(modalPage, resource.text, modalPreview.url);
      await modalPage.close();
      const page = await context.newPage();
      const baselineResponse = await page.goto(baseline.url);
      assert.ok(baselineResponse?.ok(), `Nuxt не открыл ${baseline.url}`);
      const vue = page.frameLocator('section[aria-labelledby="comparison-vue"] iframe');
      await vue.getByRole("textbox", { name: "Имя персонажа", exact: true }).waitFor();
      assert.equal(await vue.getByRole("textbox", { name: label }).count(), 0);
      const example = await call<DesignMatch & { vueExample: string }>("get_design", { id: "components/button/async-click" });
      await page.goto(example.url);
      await page.getByText("Vue-пример состояния", { exact: true }).click();
      assert.equal(await page.locator("details[open] pre code").textContent(), example.vueExample);
      const button = page.frameLocator('section[aria-labelledby="comparison-vue"] iframe').getByRole("button", { name: "Сохранить" });
      await button.click();
      await button.locator(".button__loader").waitFor();
      await button.locator(".button__loader").waitFor({ state: "detached" });
      await edit(`opendesign/${artifact}`, '  <script src="../samples.js"></script>', `  <template data-state="${state}">
      <div class="text-field" size="medium">
        <label class="text-field__label" for="consumer-code">${label}</label>
        <input class="text-field__input" id="consumer-code" type="text">
      </div>
    </template>
    <script src="../samples.js"></script>`);
      await edit(`${component}.frame.vue`, '<template v-if="state === \'sizes\'"',
        `<TextField v-if="state === '${state}'" label="${label}" />
      <template v-else-if="state === 'sizes'"`);
      await edit(`${component}.frames.ts`, "const states = {", `const states = {\n  "${state}": "${title}",`);

      const { matches } = await search();
      const match = matches.find((entry) => entry.id === frameId);
      assert.ok(match, JSON.stringify(matches));
      assert.equal(match.title, title);
      assert.equal(match.kind, "state");
      const detail = await call<DesignMatch & { artifact: string; scenario: string; html: string }>("get_design", { id: frameId });
      assert.equal(detail.id, frameId);
      assert.equal(detail.url, match.url);
      assert.equal(detail.artifact, artifact);
      assert.equal(detail.scenario, state);
      assert.ok(detail.html.includes(label));
      // Добавлен соседний фрейм. Изменился снимок исходников всей витрины,
      // но прежнее состояние и выбранная рабочая копия остались теми же.
      const updated = await call<LocalMatch>("get_design", { id: baselineId });
      assert.match(updated.provenance.source, /^[a-f0-9]{64}$/u);
      assert.notEqual(updated.provenance.source, baseline.provenance.source);
      assert.deepEqual(updated, {
        ...baseline,
        provenance: { ...baseline.provenance, source: updated.provenance.source },
      });
      const url = new URL(detail.url);
      assert.equal(url.origin + url.pathname, showcase);
      assert.equal(new URLSearchParams(url.hash.slice(1)).get("frame"), frameId);

      const linkedPage = await context.newPage();
      const response = await linkedPage.goto(url.href);
      assert.ok(response?.ok(), `Nuxt не открыл ${url.href}`);
      for (const panel of ["comparison-html", "comparison-vue"]) {
        await linkedPage.frameLocator(`section[aria-labelledby="${panel}"] iframe`)
          .getByRole("textbox", { name: label }).waitFor();
      }
      const modal = "components/modal/default";
      const clean = await call<DesignAudit>("verify_design", { id: modal, side: "html", device: "mobile" });
      assert.equal(clean.id, modal);
      assert.equal(clean.side, "html");
      assert.deepEqual(clean.violations, []);
      await edit(
        "packages/components/src/components/Modal.vue",
        `:aria-label="props.title || (!$slots.header ? 'Диалог' : undefined)"`,
        "",
      );
      const modalDetail = await call<DesignMatch>("get_design", { id: modal });
      const auditPage = await context.newPage();
      await auditPage.routeWebSocket("**/*", () => undefined);
      await auditPage.goto(modalDetail.url);
      await auditPage.frameLocator('section[aria-labelledby="comparison-vue"] iframe')
        .locator('[role="dialog"]:not([aria-label]):not([aria-labelledby])').waitFor();
      const result = await call<DesignAudit>("verify_design", { id: modal, side: "vue" });
      assert.equal(result.id, modal);
      assert.equal(result.side, "vue");
      const unnamed = result.violations.find(({ rule }) => rule === "aria-dialog-name");
      assert.ok(unnamed?.targets.some(({ element }) => element.includes("modal__window")), JSON.stringify(result));
      const [auditResponse] = await Promise.all([
        auditPage.waitForResponse((response) => response.url().includes("/__design_audit__?")),
        auditPage.getByRole("button", { name: "Проверить доступность Vue", exact: true }).click(),
      ]);
      assert.ok(auditResponse.ok(), await auditResponse.text());
      assert.deepEqual(await auditResponse.json(), result);
      await auditPage.getByText("aria-dialog-name", { exact: true }).waitFor();
      await auditPage.locator('[aria-live="polite"] p').filter({ hasText: modal }).waitFor();
      return { server: handshake.serverInfo.name, frame: frameId, url: detail.url, html: true, vue: true, modalInSandbox: true, accessibility: result };
    } finally {
      await Promise.all([browser?.close(), restored()]);
    }
  });
}
