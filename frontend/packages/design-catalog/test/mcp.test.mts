import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";

test("MCP возвращает контракт, значение токена и ссылку внутри выбранной публикации", async (t) => {
  const client = new Client({ name: "test", version: "1" });
  const showcase = createServer((request, response) => {
    if (request.url === "/projects/one/latest/__design_project.json") {
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ id: "components" }));
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise<void>((ready) => showcase.listen(0, "127.0.0.1", ready));
  t.after(() => showcase.close());
  const address = showcase.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/projects/one/latest/index.html`;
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
  const { tools } = await client.listTools();
  for (const name of ["get_design", "search_design", "preview_modal"]) {
    assert.ok(tools.some((tool) => tool.name === name));
  }
  assert.ok(tools.every((tool) => tool.annotations?.readOnlyHint === true));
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
  const impact = await call("design_impact", {
    changed: ["packages/components/src/components/Modal.vue"],
  });
  assert.ok(
    impact.results.some(
      (item: { id: string }) => item.id === "components/modal/default",
    ),
  );
  assert.ok(
    !impact.results.some(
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
    new URL(
      "../../components/design/frames/Button.examples/async-click.vue",
      import.meta.url,
    ),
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
