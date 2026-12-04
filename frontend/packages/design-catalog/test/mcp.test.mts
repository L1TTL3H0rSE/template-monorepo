import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";

test("MCP возвращает контракт, значение токена и ссылку внутри выбранной публикации", async (t) => {
  const client = new Client({ name: "test", version: "1" });
  const base = "https://showcase.example/projects/one/latest/index.html";
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [
        fileURLToPath(new URL("../src/cli/mcp.mts", import.meta.url)),
        "--showcase-url",
        base,
      ],
    }),
  );
  t.after(() => client.close());
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((tool) => tool.name).sort(), [
    "get_design",
    "search_design",
  ]);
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
  assert.equal(new URL(token.url).href.split("#")[0], base);
  assert.equal(
    new URLSearchParams(new URL(token.url).hash.slice(1)).get("frame"),
    "foundations/tokens/spacings",
  );
  const field = await call("get_design", { id: "components/text-field" });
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
      "../../components/src/components/Button.examples/async-click.vue",
      import.meta.url,
    ),
    "utf8",
  );
  assert.equal(example.vueExample, source.replaceAll("\r\n", "\n"));
  const prototypes = await call("search_design", {
    kind: "prototype",
    query: "receipt доставлено",
  });
  assert.equal(prototypes.total, 2);
  const receipt = await call("get_design", {
    id: "prototypes/receipt/v1/screen/received.html",
  });
  assert.ok(
    prototypes.matches.some(({ id }: { id: string }) => id === receipt.id),
  );
  assert.equal(receipt.kind, "prototype");
  assert.match(receipt.html, /Доставлено/u);
  assert.equal(
    receipt.url,
    base + "#" + new URLSearchParams({ frame: receipt.id }),
  );
  const missing = await client.callTool({
    name: "get_design",
    arguments: { id: "missing" },
  });
  assert.equal(missing.isError, true);
});
