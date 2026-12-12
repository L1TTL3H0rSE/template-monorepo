import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";

import { chromium } from "playwright";

import { elementFixture } from "./element-fixture.mts";
import { playgroundDraftHandler } from "../src/playgroundDraft.mts";

test("После reload отступ меняется только у выбранного элемента и входного состояния", async (t) => {
  const { root, html, vue, tokens, target, change } = elementFixture(t);
  const stable = [vue, tokens].map((file) => readFileSync(file, "utf8"));
  const handler = playgroundDraftHandler(root, "shop", undefined);
  const server = createServer((req, res) => {
    if (req.url === "/__design_draft") {
      return handler(req, res);
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(readFileSync(html));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const url = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const send = (input: unknown) =>
    page.evaluate(async (input) => {
      const response = await fetch("/__design_draft", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-opendesign-draft": "1",
        },
        body: JSON.stringify(input),
      });
      return { status: response.status, data: await response.json() };
    }, input);
  const paddings = () =>
    page
      .getByRole("button")
      .evaluateAll((buttons) =>
        buttons.map((node) => getComputedStyle(node).paddingInlineStart),
      );
  await page.goto(url + "/rev/untrusted/index.html");
  assert.equal((await send({ ...target, operation: "read" })).status, 403);
  await page.goto(url + "/?state=list");
  assert.deepEqual(await paddings(), ["8px", "8px"]);
  const read = await send({ ...target, operation: "read" });
  assert.equal(read.status, 200);
  const edit = { ...change, source: read.data.source };
  const prepared = await send({ ...edit, operation: "prepare" });
  assert.equal(prepared.status, 200);
  assert.match(
    prepared.data.diff,
    /padding-inline-start: var\(--spacing-06\)/u,
  );
  const apply = {
    ...edit,
    operation: "write",
    expected: prepared.data.expected,
  };
  assert.equal((await send(apply)).status, 200);
  await page.reload();
  assert.deepEqual(await paddings(), ["16px", "8px"]);
  assert.equal((await send(apply)).status, 409);
  await page.goto(url + "/?state=empty");
  assert.deepEqual(await paddings(), ["8px", "8px"]);
  assert.deepEqual(
    [vue, tokens].map((file) => readFileSync(file, "utf8")),
    stable,
  );
});
