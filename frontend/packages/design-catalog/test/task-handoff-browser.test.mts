import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { chromium, type Page } from "playwright";

const url = process.env.OPENDESIGN_BROWSER_URL;

// Последним идёт минимальный размер окна, на нём тест продолжает нажимать кнопки.
const viewports = [
  { width: 428, height: 926 },
  { width: 390, height: 844 },
  { width: 375, height: 812 },
  { width: 360, height: 640 },
];

async function checkPanelFits(page: Page, stage: string) {
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    const { count, overflow } = await page
      .locator("#design-task")
      .evaluate((panel) => {
        const { paddingRight, borderRightWidth } = getComputedStyle(panel);
        // Поле панели и отступ страницы скрывают выход за рамку от проверки scrollWidth.
        const edge =
          panel.getBoundingClientRect().right -
          parseFloat(paddingRight) -
          parseFloat(borderRightWidth);
        const items = [...panel.querySelectorAll("*")].filter((item) =>
          item.checkVisibility(),
        );
        const overflow = items
          .filter(
            (item) =>
              item.getBoundingClientRect().right > edge + 0.5 ||
              (item.matches("button, a") &&
                item.scrollWidth > item.clientWidth + 1 &&
                getComputedStyle(item).display !== "inline"),
          )
          .map((item) => item.tagName + " " + item.textContent.trim());
        if (document.documentElement.scrollWidth > innerWidth) {
          overflow.push("Страница");
        }
        return { count: items.length, overflow };
      });
    assert.ok(count > 0);
    assert.deepEqual(
      overflow,
      [],
      `${stage}, ${viewport.width} × ${viewport.height}`,
    );
  }
}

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
    await checkPanelFits(page, "Задача подготовлена");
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
    // 40 символов без пробелов, предел handoffLabel.
    const label = "Проверка_узкой_панели_с_длинной_меткой42";
    const receiving = client.callTool({
      name: "receive_design_task",
      arguments: { label },
    });
    const submit = panel.getByRole("button", { name: "Передать · " + label });
    await submit.waitFor();
    await checkPanelFits(page, "Чат подключён");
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
    await checkPanelFits(page, "ID отправлен");
  },
);
