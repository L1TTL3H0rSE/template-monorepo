import type { IncomingMessage, ServerResponse } from "node:http";

import { z } from "zod";

import { analyzeDesignState, auditFrame } from "./accessibility.mts";
import type { AuditSelection, AuditResult } from "./accessibility.mts";
import { auditHeader } from "./auditRequest.ts";
import { catalogStates } from "./catalog/states.ts";
import { frameId } from "./model.ts";
import type { CatalogSection } from "./model.ts";
import { runScenario } from "./runScenario.mts";
import { resolveSize, type Viewports } from "./viewports.ts";

const selectionSchema = z
  .object({
    id: z.string().min(1).max(512),
    side: z.enum(["html", "vue"]),
    scenario: z.string().min(1).max(128).optional(),
    through: z.coerce.number().int().positive().max(100).optional(),
    variant: z.string().min(1).max(128).optional(),
    device: z.string().min(1).max(128),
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
  catalog: () => Promise<{ sections: CatalogSection[]; viewports: Viewports }>,
  onResult?: (selection: AuditSelection, result: AuditResult) => void,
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
      const { sections, viewports } = await catalog();
      const size = resolveSize(viewports, selection.device);
      if (!size) {
        res
          .writeHead(400)
          .end(JSON.stringify({ error: "Неизвестный размер окна." }));
        return;
      }
      const state = catalogStates(sections).find(
        (s) => (frameId(s.file) ?? s.file) === selection.id,
      );
      const key = state?.values.join("/") ?? "";
      const scenario = state?.item.scenarios?.[key]?.find(
        (s) => s.id === selection.scenario,
      );
      if (selection.scenario || selection.through !== undefined) {
        if (
          !scenario ||
          selection.side !== "vue" ||
          (selection.fixture && selection.fixture !== scenario.fixture)
        ) {
          throw new Error(
            "Недоступный сценарий для выбранного фрейма и фикстуры",
          );
        }
        selection.fixture = scenario.fixture;
      }
      const variants = state?.item.artifactTargets?.[key];
      const target = selection.variant
        ? variants?.find((t) => t.id === selection.variant)
        : variants?.[0];
      if (selection.variant && !target) {
        throw new Error("Нет такого варианта HTML");
      }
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
        const viewport = { width: size.width, height: size.height };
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
        if (selection.side === "html" && target?.clock) {
          await page.clock.setFixedTime(new Date(target.clock));
        }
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
        if (selection.side === "html" && target?.ready) {
          await page
            .locator('[data-design-ready="' + target.ready + '"]')
            .waitFor({ state: "attached", timeout: target.timeoutMs ?? 10000 });
        }
        const scenarioResult = scenario
          ? await runScenario(page, scenario, selection.through)
          : undefined;
        result = await analyzeDesignState(AxeBuilder, page, selection, {
          "aria-dialog-name": { enabled: true },
        });
        if (scenarioResult) {
          result.scenarioResult = scenarioResult;
          result.screenshot =
            "data:image/jpeg;base64," +
            (
              await page.screenshot({
                type: "jpeg",
                quality: 70,
                animations: "disabled",
              })
            ).toString("base64");
        }
        if (selection.side === "html") {
          result.rendered = (await page.locator("body").innerText()).slice(
            0,
            4000,
          );
        }
      } finally {
        await browser.close();
      }
      onResult?.(selection, result);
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
