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
  const { used_by } = await call("used_by", { id: "components/button" });
  assert.ok(
    used_by.imports.some(
      (use: { basis: string; file: string }) =>
        use.basis === "vue-import" &&
        use.file === "applications/web/app/components/CharacterCard.vue",
    ),
  );
  assert.ok(
    used_by.artifacts.some(
      (use: { basis: string; states: string[] }) =>
        use.basis === "html-pair" &&
        use.states.includes("components/card/character"),
    ),
  );
  const badge = await call("get_design", { id: "components/badge" });
  assert.ok(
    badge.used_by.imports.some(
      (use: { file: string; binding: string }) =>
        use.file.endsWith("/CharacterProfileScreen.vue") &&
        use.binding === "StatusBadge",
    ),
  );
  assert.ok(
    badge.used_by.artifacts.some((use: { states: string[] }) =>
      use.states.includes("screens/character-profile/page-error"),
    ),
  );
  assert.equal(
    (
      await client.callTool({
        name: "used_by",
        arguments: { id: "screens/characters" },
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
