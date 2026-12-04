import type { IncomingMessage, ServerResponse } from "node:http";

import { z } from "zod";

import { analyzeDesignState, auditFrame } from "./accessibility.mts";
import type { AuditResult } from "./accessibility.mts";
import { auditHeader } from "./auditRequest.ts";
import type { CatalogSection } from "./model.ts";

const selectionSchema = z
  .object({
    id: z.string().min(1).max(512),
    side: z.enum(["html", "vue"]),
    device: z.enum(["mobile", "desktop"]),
    fixture: z.string().min(1).max(512).optional(),
  })
  .strict();

export function isLocalShowcase(url: URL) {
  return (
    ["http:", "https:"].includes(url.protocol) &&
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
    !url.username &&
    !url.password
  );
}

export function designAuditHandler(
  base: string,
  catalog: () => Promise<{ sections: CatalogSection[] }>,
) {
  let running = false;
  return async (req: IncomingMessage, res: ServerResponse) => {
    const protocol =
      "encrypted" in req.socket && req.socket.encrypted ? "https:" : "http:";
    const host = req.socket.localAddress === "::1" ? "[::1]" : "127.0.0.1";
    const origin = protocol + "//" + host + ":" + req.socket.localPort;
    const remote = req.socket.remoteAddress;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    if (
      req.method !== "POST" ||
      req.headers[auditHeader] !== "1" ||
      !["127.0.0.1", "::ffff:127.0.0.1", "::1"].includes(remote ?? "") ||
      !URL.canParse(protocol + "//" + (req.headers.host ?? "invalid")) ||
      !isLocalShowcase(new URL(protocol + "//" + req.headers.host))
    ) {
      res.writeHead(403).end(
        JSON.stringify({
          error: "Проверка доступна только в локальной dev-витрине.",
        }),
      );
      return;
    }
    if (running) {
      res
        .writeHead(409)
        .end(
          JSON.stringify({ error: "Проверка доступности уже выполняется." }),
        );
      return;
    }
    const params = new URL(req.url ?? "/", origin).searchParams;
    const parsed = selectionSchema.safeParse(Object.fromEntries(params));
    if (!parsed.success) {
      res.writeHead(400).end(
        JSON.stringify({
          error: "Некорректные параметры проверки доступности.",
        }),
      );
      return;
    }
    const selection = parsed.data;
    running = true;
    try {
      const { sections } = await catalog();
      const url = new URL(
        auditFrame(sections, selection),
        new URL(base, origin),
      );
      const [{ AxeBuilder }, { chromium }] = await Promise.all([
        import("@axe-core/playwright"),
        import("playwright"),
      ]);
      const browser = await chromium.launch({ timeout: 10_000 });
      let result: AuditResult;
      try {
        const viewport =
          selection.device === "mobile"
            ? { width: 390, height: 844 }
            : { width: 1280, height: 800 };
        const context = await browser.newContext({
          viewport,
          serviceWorkers: "block",
        });
        // Перезагрузка Vite во время генерации каталога прерывает запуск axe.
        await context.routeWebSocket("**/*", () => undefined);
        await context.route("**/*", (route) =>
          new URL(route.request().url()).origin === url.origin
            ? route.continue()
            : route.abort(),
        );
        const page = await context.newPage();
        page.setDefaultTimeout(10_000);
        const response = await page.goto(url.href);
        if (!response?.ok()) {
          throw new Error("Не удалось открыть выбранную сторону.");
        }
        await page
          .locator(selection.side === "vue" ? "#frame > *" : "body > *")
          .first()
          .waitFor({ state: "attached" });
        if (selection.side === "vue") {
          await page.waitForFunction(() => {
            const content = document.querySelector("#frame main");
            return !content || content.childElementCount > 0;
          });
          if (
            await page
              .getByRole("heading", { name: "Фрейм недоступен" })
              .count()
          ) {
            throw new Error("Выбранный Vue-фрейм не загрузился.");
          }
        }
        result = await analyzeDesignState(AxeBuilder, page, selection, {
          "aria-dialog-name": { enabled: true },
        });
      } finally {
        await browser.close();
      }
      res.end(JSON.stringify(result));
    } catch (error) {
      res.writeHead(422).end(
        JSON.stringify({
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    } finally {
      running = false;
    }
  };
}
