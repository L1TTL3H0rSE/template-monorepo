import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { chromium } from "playwright";

const url = process.env.OPENDESIGN_BROWSER_URL;

test(
  "Задача остаётся у исходной карточки при переходе к кнопке и передаётся только выбранному клиенту MCP",
  { skip: !url },
  async (t) => {
    assert.ok(url);
    const { id: app } = await (
      await fetch(new URL("__design_project.json", url))
    ).json();
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
    });
    const frame = "components/card/with-action";
    const goal = "Перенеси действия карточки в меню";
    await page.goto(url + "#frame=" + frame + "&device=mobile");
    const toggle = page.getByRole("button", {
      name: "Задача агенту",
      exact: true,
    });
    await toggle.click();
    const panel = page.locator("#design-task");
    await panel.locator("textarea").fill(goal);
    await panel.getByRole("button", { name: "Подготовить задачу" }).click();
    const open = panel
      .locator("summary")
      .filter({ hasText: "Передать через MCP" });
    await open.waitFor();
    const command = await panel
      .locator("code")
      .filter({ hasText: "design:task status" })
      .innerText();
    await page.goto(url + "#frame=components/button/primary");
    await page.locator("#frame-title").filter({ hasText: "Кнопка" }).waitFor();
    if ((await toggle.getAttribute("aria-expanded")) !== "true") {
      await toggle.click();
    }
    await open.click();
    const client = new Client({ name: "handoff-test", version: "1" });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [
          fileURLToPath(new URL("../src/cli/mcp.mts", import.meta.url)),
          "--app",
          app,
          "--showcase-url",
          url,
        ],
      }),
    );
    t.after(() => client.close());
    const label = "Проверка-42";
    const receiving = client.callTool({
      name: "receive_design_task",
      arguments: { label },
    });
    const submit = panel.getByRole("button", { name: "Передать · " + label });
    await submit.click();
    const response = CallToolResultSchema.parse(await receiving);
    const block = response.content[0];
    assert.ok(
      block?.type === "text" && !response.isError,
      JSON.stringify(response.content),
    );
    const result = JSON.parse(block.text);
    assert.equal(result.command, command);
    assert.equal(result.input.frame, frame);
    assert.equal(result.input.goal, goal);
    assert.equal(result.input.device, "mobile");
    await panel.getByText("ID отправлен", { exact: false }).waitFor();
    assert.equal(await submit.count(), 0);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  },
);
