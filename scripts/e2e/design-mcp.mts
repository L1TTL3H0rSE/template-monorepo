import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import type { BrowserType } from "playwright";

import { launch, stop } from "./runtime.mts";

interface RpcResponse {
  jsonrpc: "2.0";
  id: number;
  result?: unknown;
  error?: unknown;
}

interface DesignMatch {
  id: string;
  kind: string;
  title: string;
  url: string;
}

export async function smokeDesignMcp(
  chromium: BrowserType,
  workspace: string,
  pnpm: string,
  origin: string,
  signal: AbortSignal,
) {
  const showcase = new URL("/__opendesign/", origin).href;
  const proc = launch(process.execPath, [pnpm, "design:mcp"], {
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

  const state = "consumer-" + randomUUID();
  const frameId = "components/text-field/" + state;
  const title = "Ввод кода " + state;
  const label = "Код орхидеи";
  const artifact = "design-system/frames/text-field.html";
  const component = "packages/components/src/components/TextField";
  const originals = new Map<string, string>();
  const restored = async () => {
    for (const [file, content] of originals) {
      await writeFile(file, content);
    }
  };
  let browser;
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
        delay(10_000, undefined, { signal: timer.signal }).then(() => {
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
  async function edit(relative: string, anchor: string, replacement: string) {
    const path = join(workspace, relative);
    const source = await readFile(path, "utf8");
    assert.ok(source.includes(anchor), `Не найдена точка вставки: ${relative}`);
    originals.set(path, source);
    await writeFile(path, source.replace(anchor, replacement));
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
    for (const name of ["search_design", "get_design"]) {
      assert.ok(tools.some((tool) => tool.name === name), `MCP не объявил ${name}`);
    }
    const search = () => call<{ matches: DesignMatch[] }>("search_design", { query: state, kind: "state" });
    assert.deepEqual((await search()).matches, []);
    const baselineId = "components/text-field/default";
    const baseline = await call<DesignMatch>("get_design", { id: baselineId });
    assert.equal(baseline.id, baselineId);
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    context.setDefaultTimeout(30_000);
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
    const prototypes = await call<{ matches: DesignMatch[] }>("search_design", { kind: "prototype", query: "receipt доставлено" });
    const receipt = prototypes.matches.find(match => match.id.endsWith("/screen/received.html"));
    assert.ok(receipt);
    await page.goto(receipt.url);
    await page.frameLocator("#frame-preview").getByText("Доставлено", { exact: true }).waitFor();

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
    assert.deepEqual(await call<DesignMatch>("get_design", { id: baselineId }), baseline);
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
    return { server: handshake.serverInfo.name, frame: frameId, url: detail.url, html: true, vue: true };
  } finally {
    signal.removeEventListener("abort", abort);
    reader.close();
    await Promise.all([browser?.close(), stop(proc), restored()]);
  }
}
