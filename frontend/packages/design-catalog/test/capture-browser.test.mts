import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";

import { chromium } from "playwright";

import { designAuditHandler } from "../src/accessibility-dev.mts";
import { auditResource, requestDesignAudit } from "../src/auditRequest.ts";
import { captureContextOptions, openDesignState } from "../src/capture.mts";
import { assembleCatalog } from "../src/model.ts";
import { quickSizes } from "../src/viewports.ts";

const selection = {
  id: "screens/orders/empty",
  side: "vue",
  device: "desktop",
} as const;
const catalog = {
  ...assembleCatalog(
    [
      {
        group: "screens/orders",
        section: "screens",
        title: "Заказы",
        description: "",
        order: 0,
        states: { empty: "Пусто" },
        artifacts: { empty: "prototypes/orders/empty.html" },
        scenarios: {
          empty: [
            {
              id: "static",
              title: "Только контрольный кадр",
              steps: [
                { action: "click", element: "missing" },
                {
                  action: "visible",
                  role: "heading",
                  name: "Пусто",
                  htmlFrame: selection.id,
                },
                { action: "focused", element: "missing" },
              ],
            },
          ],
        },
      },
    ],
    [{ id: "screens", title: "Экраны", items: [] }],
  ),
  viewports: { options: quickSizes, compact: 768 },
};

test(
  "Оборванная проверка закрывает свою страницу и освобождает место для новой",
  { timeout: 30_000 },
  async (t) => {
    const completed: string[] = [];
    const audit = designAuditHandler(
      "/",
      async () => catalog,
      ({ id }) => completed.push(id),
    );
    const server = createServer((req, res) => {
      if (req.url?.startsWith("/" + auditResource)) {
        return audit(req, res);
      }
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      if (req.url?.startsWith("/frame.html")) {
        res.once("close", () => server.emit("frameClosed"));
        res.write('<main id="frame">Загружаем заказы</main>');
        server.emit("frameRequested");
        return;
      }
      res.end(
        '<!doctype html><html lang="ru"><title>Заказы</title><main><h1>Пусто</h1></main></html>',
      );
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
    const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    const pending = once(server, "frameRequested");
    const closed = once(server, "frameClosed");
    const controller = new AbortController();
    const first = requestDesignAudit(base, selection, controller.signal);
    await Promise.race([pending, first]);
    await assert.rejects(
      requestDesignAudit(base, selection),
      /уже выполняется/u,
    );
    controller.abort();
    await assert.rejects(first, { name: "AbortError" });
    await closed;
    await assert.rejects(
      requestDesignAudit(base, { ...selection, side: "nuxt" }),
      /маршрут в работающем Nuxt/u,
    );
    const request = {
      ...selection,
      side: "html",
      scenario: "static",
    } as const;
    await assert.rejects(
      requestDesignAudit(base, { ...request, through: 1 }),
      /нет контрольного HTML/u,
    );
    const result = await requestDesignAudit(base, request);
    assert.deepEqual(result.checkpoint, {
      id: selection.id,
      through: 3,
    });
    assert.equal(result.scenarioResult, undefined);
    assert.equal(result.rendered, "Пусто");
    assert.deepEqual(completed, [selection.id]);
  },
);

test("Общий таймаут действует ещё до запуска браузера, поздний результат не записывается", async (t) => {
  let release!: () => void;
  const deferred = new Promise<void>((ready) => {
    release = ready;
  });
  let attempt = 0;
  const audit = designAuditHandler(
    "/",
    async () => {
      if (++attempt === 1) {
        await deferred;
      }
      return catalog;
    },
    () => assert.fail("Проверка отменена"),
    100,
  );
  const server = createServer(audit);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  await assert.rejects(
    requestDesignAudit(base, selection),
    /превысила отведённое время/u,
  );
  release();
  await assert.rejects(
    requestDesignAudit(base, { ...selection, device: "unknown" }),
    /размер окна/u,
  );
  assert.equal(attempt, 2);
});

const url = process.env.OPENDESIGN_BROWSER_URL;
test(
  "Снимок дожидается настоящего Vue-рендера и применяет время HTML",
  { skip: !url },
  async (t) => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage(captureContextOptions(quickSizes[0]!));
    const id = "components/button/primary";
    const frame = new URL("frame.html?frame=" + id + "&fixture=sample", url);
    const clock = "2026-03-15T17:00:00Z";
    let release!: () => void;
    const deferred = new Promise<void>((ready) => {
      release = ready;
    });
    await page.route(
      "**/design-system/catalog.json",
      async (route) => {
        await deferred;
        await route.continue();
      },
      { times: 1 },
    );
    const waiting = openDesignState(
      page,
      frame,
      { id, side: "vue", fixture: "sample" },
      { clock },
    );
    await page
      .locator('#frame[data-design-render="initializing"]')
      .waitFor({ state: "attached" });
    release();
    await waiting;
    assert.equal(await page.getByRole("button").count(), 1);
    assert.equal(await page.evaluate(() => Date.now()), Date.parse(clock));
    await page.route(
      "**/design-system/catalog.json",
      (route) => route.fulfill({ status: 500 }),
      { times: 1 },
    );
    await assert.rejects(
      openDesignState(page, frame, { id, side: "vue", fixture: "sample" }),
      /Vue-фрейм не загрузился/u,
    );
    const html = new URL(
      "__design__/design-system/frames/button.html?state=primary",
      url,
    );
    await openDesignState(page, html, { id, side: "html" }, { clock });
    assert.equal(await page.evaluate(() => Date.now()), Date.parse(clock));

    const route = new URL("__route_failure__", url);
    await page.route(route.href, (request) =>
      request.fulfill({
        contentType: "text/html",
        body: `<span data-design-app-state="offline" data-design-app-id="screens/orders/list"
          data-design-unexpected-frame="screens/orders/empty"></span>`,
      }),
    );
    await assert.rejects(
      openDesignState(page, route, { id: "screens/orders/list", side: "nuxt" }),
      /Nuxt открыл screens\/orders\/empty вместо screens\/orders\/list/u,
    );
  },
);
