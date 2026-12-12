import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer, type RequestListener } from "node:http";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";

import { legacyFrameFile } from "../src/model.ts";
import {
  sha256,
  snapshotFile,
  snapshotRevision,
  worktreeId,
  type DesignSnapshot,
} from "../src/snapshot.mts";
import { quickSizes } from "../src/viewports.ts";
import { componentsPath } from "../src/workspace-config.mts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const library = componentsPath(root);

async function connect(t: TestContext, path: string, handler: RequestListener) {
  const client = new Client({ name: "test", version: "1" });
  const showcase = createServer(handler);
  await new Promise<void>((ready) => showcase.listen(0, "127.0.0.1", ready));
  t.after(() => showcase.close());
  const address = showcase.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/projects/one/${path}`;
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [
        fileURLToPath(new URL("../src/cli/mcp.mts", import.meta.url)),
        "--app",
        "components",
        "--showcase-url",
        base,
      ],
    }),
  );
  t.after(() => client.close());
  async function call(name: string, args: Record<string, unknown>) {
    const result = CallToolResultSchema.parse(
      await client.callTool({ name, arguments: args }),
    );
    const block = result.content[0];
    assert.ok(
      block?.type === "text" && !result.isError,
      JSON.stringify(result.content),
    );
    return JSON.parse(block.text);
  }
  return { client, call, base };
}

test("MCP возвращает локальный контракт, значение токена и ссылку на dev-витрину", async (t) => {
  const worktree = worktreeId(root, "components");
  const { client, call, base } = await connect(
    t,
    "index.html",
    (request, response) => {
      if (request.url === "/projects/one/__design_project.json") {
        response.setHeader("Content-Type", "application/json");
        response.end(
          JSON.stringify({ id: "components", development: true, worktree }),
        );
        return;
      }
      response.writeHead(404).end();
    },
  );
  const { tools } = await client.listTools();
  for (const name of [
    "get_design",
    "search_design",
    "preview_modal",
    "receive_design_task",
  ]) {
    assert.ok(tools.some((tool) => tool.name === name));
  }
  assert.ok(tools.every((tool) => tool.annotations?.readOnlyHint === true));
  const context = await call("get_design_context", {
    goal: "Таблица с поиском и ошибкой загрузки",
    frame: "components/modal/default",
    primitives: ["Button"],
  });
  assert.equal(context.focus.id, "components/modal/default");
  assert.deepEqual(context.missingPrimitives, ["Table"]);
  const input = context.components.find(
    (entry: { id: string }) => entry.id === "components/text-field",
  );
  assert.equal(input.match, "suggested");
  assert.deepEqual(input.contract.models, ["modelValue"]);
  assert.ok(
    context.tokens.some((entry: { id: string }) => entry.id.includes("error")),
  );
  assert.doesNotMatch(
    JSON.stringify(context),
    /Имя персонажа|<template|<button/u,
  );
  assert.ok(Buffer.byteLength(JSON.stringify(context)) < 8192);
  const impact = await call("design_impact", {
    changed: [library + "/src/components/Modal.vue"],
  });
  assert.equal(impact.provenance.mode, "workspace");
  assert.equal(impact.provenance.worktree, worktree);
  assert.match(impact.provenance.source, /^[a-f0-9]{64}$/u);
  assert.ok(
    impact.results.some(
      (item: { id: string }) => item.id === "components/modal/default",
    ),
  );
  assert.ok(
    impact.results.some(
      (item: { id: string }) => item.id === "components/modal/table",
    ),
  );
  const rendered = await call("get_design", {
    id: "components/modal/default",
    render: true,
  });
  assert.equal(rendered.preview.kind, "unavailable");
  assert.equal(
    (
      await client.callTool({
        name: "verify_design",
        arguments: {
          id: "components/modal/default",
          side: "vue",
          scenario: "escape",
        },
      })
    ).isError,
    true,
  );
  const { matches, total } = await call("search_design", {
    query: "spacing",
    limit: 1,
    kind: "token",
  });
  assert.equal(matches.length, 1);
  assert.ok(total > 1);
  const token = await call("get_design", { id: matches[0].id });
  assert.equal(token.group, "spacing");
  assert.match(token.value, /^[\d.]+(?:rem|px)$/u);
  assert.equal(typeof token.url, "string", JSON.stringify(token));
  assert.equal(new URL(token.url).href.split("#")[0], base);
  assert.equal(
    new URLSearchParams(new URL(token.url).hash.slice(1)).get("frame"),
    "foundations/tokens/spacings",
  );
  const field = await call("get_design", { id: "components/text-field" });
  const { used_by } = await call("used_by", { id: "components/button" });
  assert.ok(Array.isArray(used_by.imports));
  assert.ok(Array.isArray(used_by.artifacts));
  assert.equal(
    (
      await client.callTool({
        name: "used_by",
        arguments: { id: "missing" },
      })
    ).isError,
    true,
  );
  assert.equal(field.contract.name, "TextField");
  assert.ok(
    field.states.some(
      (s: { id: string }) => s.id === "components/text-field/with-hint",
    ),
  );
  const hint = await call("get_design", {
    id: "components/text-field/with-hint",
  });
  assert.equal(hint.scenario, "with-hint");
  assert.match(hint.html, /aria-describedby=/u);
  assert.doesNotMatch(hint.html, /<template\b/u);
  assert.equal(hint.vueExample, undefined);
  const example = await call("get_design", {
    id: "components/button/async-click",
  });
  const source = await readFile(
    join(root, library, "design/frames/Button.examples/async-click.vue"),
    "utf8",
  );
  assert.equal(example.vueExample, source.replaceAll("\r\n", "\n"));
  const missing = await client.callTool({
    name: "get_design",
    arguments: { id: "missing" },
  });
  assert.equal(missing.isError, true);

  const uri = "ui://opendesign/modal.html";
  const mimeType = "text/html;profile=mcp-app";
  const preview = tools.find((tool) => tool.name === "preview_modal");
  assert.deepEqual(preview?._meta?.ui, { resourceUri: uri });
  const { resources } = await client.listResources();
  assert.equal(
    resources.find((resource) => resource.uri === uri)?.mimeType,
    mimeType,
  );
  const {
    contents: [resource],
  } = await client.readResource({ uri });
  assert.ok(resource && "text" in resource);
  assert.equal(resource.mimeType, mimeType);
  assert.match(resource.text, /--modal-width-medium:/u);
  assert.match(resource.text, /dialog\.showModal\(\)/u);
  assert.doesNotMatch(resource.text, /(?:href|src)="\.\.\//u);
  const modal = await call("preview_modal", {});
  assert.equal(modal.id, "components/modal/default");
  assert.equal(
    modal.url,
    base + "#" + new URLSearchParams({ frame: modal.id, compare: "1" }),
  );
});

test("MCP закрепляет latest за опубликованной ревизией и не подмешивает локальные данные", async (t) => {
  const id = "components/modal/default";
  const html = "design-system/frames/modal.html";
  const system = "design-system/catalog.json";
  const label = "Архивная модалка";
  const assets: Record<string, string> = {
    [html]: `<template data-state="default"><p>${label}</p></template>`,
    [system]: JSON.stringify({
      components: [
        {
          name: "Modal",
          description: label,
          props: [{ name: "archived", required: true }],
          slots: [],
        },
      ],
      tokens: { spacing: [{ name: "test", value: "123px" }] },
    }),
  };
  const snapshot: DesignSnapshot = {
    schemaVersion: 1,
    app: "components",
    provenance: { source: sha256("A") },
    files: { [html]: sha256(assets[html]!), [system]: sha256(assets[system]!) },
    replay: sha256("private"),
    scenarioIdsByFrame: { [id]: ["closed"] },
    viewports: { options: quickSizes, compact: 700 },
    sections: [
      {
        id: "components",
        title: "Компоненты",
        items: [
          {
            id: "modal",
            group: "components/modal",
            primitive: "Modal",
            title: label,
            description: label,
            width: 100,
            height: 100,
            controls: [],
            frames: { "": legacyFrameFile(id) },
            published: { "": true },
            artifacts: { "": html },
            scenarioIds: { "": "default" },
          },
        ],
      },
    ],
  };
  assets[snapshotFile] = JSON.stringify(snapshot);
  const revision = snapshotRevision(snapshot.files, assets[snapshotFile]);
  const prefix = "/projects/one/rev/" + revision + "/";
  const serve: RequestListener = (request, response) => {
    const url = request.url!;
    if (url.endsWith("/__design_project.json")) {
      response.end(JSON.stringify({ id: "components" }));
    } else if (url === "/projects/one/revisions.json") {
      response.end(JSON.stringify({ latest: revision }));
    } else if (
      url.startsWith(prefix) &&
      Object.hasOwn(assets, url.slice(prefix.length))
    ) {
      response.end(assets[url.slice(prefix.length)]);
    } else {
      response.writeHead(404).end();
    }
  };
  const { base, client, call } = await connect(t, "latest/index.html", serve);
  const result = await call("search_design", { kind: "state" });
  assert.deepEqual(
    result.matches.map((row: { id: string }) => row.id),
    [id],
  );
  assert.equal(result.provenance.revision, revision);
  const detail = await call("get_design", { id });
  assert.deepEqual(detail.provenance, {
    ...snapshot.provenance,
    mode: "published",
    revision,
  });
  assert.equal(detail.html, `<p>${label}</p>`);
  assert.equal(detail.implementation, undefined);
  assert.equal(
    detail.url.split("#")[0],
    new URL(prefix + "index.html", base).href,
  );
  assert.deepEqual(detail.scenarios, [{ id: "closed" }]);
  const component = await call("get_design", { id: "components/modal" });
  assert.equal(component.contract.description, label);
  assert.equal(component.used_by, undefined);
  const context = await call("get_design_context", {
    goal: "Modal",
    frame: id,
  });
  assert.equal(context.provenance.revision, revision);
  assert.deepEqual(context.components[0].contract.required, ["archived"]);
  assert.equal(context.components[0].title, label);
  assert.equal(context.components[0].match, "exact");
  assert.equal(
    (await call("get_design", { id: "tokens/test" })).value,
    "123px",
  );
  const impact = await call("design_impact", {});
  assert.deepEqual(
    impact.results.map((row: { id: string }) => row.id),
    [id],
  );
  assert.deepEqual(impact.results[0].coverage.scenarios, ["closed"]);
  for (const [name, args] of [
    ["used_by", { id: "components/modal" }],
    ["design_impact", { changed: [library + "/src/components/Modal.vue"] }],
    ["get_design", { id: "components/modal/table" }],
    ["preview_modal", {}],
    ["inspect_live", { code: "a".repeat(32) }],
    ["receive_design_task", { label: "Проверка-42" }],
  ] as const) {
    assert.equal(
      (await client.callTool({ name, arguments: args })).isError,
      true,
    );
  }
  await assert.rejects(
    client.readResource({ uri: "ui://opendesign/modal.html" }),
    /локальном проекте/u,
  );
  const pinned = await connect(t, "rev/" + revision + "/index.html", serve);
  assert.equal((await pinned.call("get_design", { id })).html, detail.html);
  for (const file of [html, system, snapshotFile]) {
    const original = assets[file]!;
    assets[file] = original + " ";
    const { isError, content } = await client.callTool({
      name: "get_design",
      arguments: { id },
    });
    assert.equal(isError, true);
    assert.match(JSON.stringify(content), /не совпало|не соответствует/u);
    assets[file] = original;
  }
  delete assets[snapshotFile];
  assert.equal(
    (await client.callTool({ name: "search_design", arguments: {} })).isError,
    true,
  );
});

test("inspect_live передаёт одноразовый код только локальной витрине этого worktree", async (t) => {
  const app = "components";
  const code = randomUUID().replaceAll("-", "");
  const result = {
    mode: "live",
    app,
    frame: "components/modal/default",
    side: "vue",
    session: randomUUID(),
    mount: randomUUID(),
    revision: 1,
  };
  let worktree = worktreeId(root, app);
  let attempts = 0;
  const { client, call } = await connect(t, "index.html", (req, res) => {
    if (req.url?.endsWith("__design_project.json")) {
      res.end(JSON.stringify({ id: app, development: true, worktree }));
      return;
    }
    attempts++;
    assert.equal(req.method, "POST");
    assert.equal(req.url, "/projects/one/__design_live__/inspect");
    assert.equal(req.headers["x-opendesign-live"], "1");
    let body = "";
    req.on("data", (part) => {
      body += part;
    });
    req.once("end", () => {
      assert.deepEqual(JSON.parse(body), { app, code });
      if (attempts === 1) {
        res.end(JSON.stringify(result));
      } else {
        res.writeHead(403).end();
      }
    });
  });
  assert.deepEqual(await call("inspect_live", { code }), result);
  const inspect = () =>
    client.callTool({ name: "inspect_live", arguments: { code } });
  const second = await inspect();
  assert.equal(second.isError, true);
  assert.ok(!JSON.stringify(second).includes(code));
  worktree = "other";
  assert.equal((await inspect()).isError, true);
  assert.equal(attempts, 2);
});

test("MCP отменяет HTTP-аудит вслед за клиентом и отвергает другую рабочую копию", async (t) => {
  const events = new EventEmitter();
  const app = "components";
  let marker = { id: app, development: true, worktree: worktreeId(root, app) };
  let attempts = 0;
  const { client, call } = await connect(t, "index.html", (req, res) => {
    if (req.url?.endsWith("__design_project.json")) {
      res.end(JSON.stringify(marker));
    } else if (req.url?.includes("/__design_audit__?")) {
      attempts++;
      if (attempts === 1) {
        res.once("close", () => events.emit("closed"));
        events.emit("started");
      } else {
        const params = new URL(req.url, "http://localhost").searchParams;
        const observedFrame =
          params.get("side") === "nuxt" ? params.get("id") : undefined;
        res.end(JSON.stringify({ passed: true, observedFrame }));
      }
    } else {
      res.writeHead(404).end();
    }
  });
  const args = { id: "components/modal/default", side: "vue" };
  const controller = new AbortController();
  const signal = AbortSignal.timeout(10_000);
  const started = once(events, "started", { signal });
  const cancelled = assert.rejects(
    client.callTool({ name: "verify_design", arguments: args }, undefined, {
      signal: controller.signal,
    }),
  );
  await started;
  const closed = once(events, "closed", { signal });
  controller.abort();
  await Promise.all([cancelled, closed]);
  assert.equal((await call("verify_design", args)).passed, true);
  const native = { id: "screens/characters/list", side: "nuxt" };
  assert.equal((await call("verify_design", native)).observedFrame, native.id);

  marker = {
    ...marker,
    worktree: worktreeId(fileURLToPath(new URL(".", import.meta.url)), app),
  };
  const other = await client.callTool({
    name: "verify_design",
    arguments: args,
  });
  assert.equal(other.isError, true);
  assert.match(JSON.stringify(other.content), /рабочей копии/u);
  assert.equal(attempts, 3);
  marker = { ...marker, id: "billing" };
  const missing = await call("get_design", { id: args.id });
  assert.equal(missing.provenance.mode, "unavailable");
  assert.equal(missing.html, undefined);
  assert.equal(missing.url, undefined);
});
