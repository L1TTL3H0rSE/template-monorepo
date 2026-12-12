import type { IncomingMessage, ServerResponse } from "node:http";

import type { Browser } from "playwright";
import { z } from "zod";

import { abortable } from "./abortable.mts";
import { analyzeDesignState, auditFrame } from "./accessibility.mts";
import type { AuditSelection, AuditResult } from "./accessibility.mts";
import { auditHeader } from "./auditRequest.ts";
import {
  assertSafeCapture,
  captureContextOptions,
  installProfile,
  openDesignState,
  settleDesignState,
} from "./capture.mts";
import { catalogStates } from "./catalog/states.ts";
import { safeMarker, safeScreen } from "./liveProtocol.ts";
import { frameId } from "./model.ts";
import type { CatalogSection } from "./model.ts";
import { selectProfile } from "./profiles.ts";
import { runScenario } from "./runScenario.mts";
import { scenarioCheckpoint } from "./scenarios.ts";
import { captureTimeline, type TimelineResult } from "./timeline.mts";
import { resolveSize, type Viewports } from "./viewports.ts";

const selectionSchema = z
  .object({
    id: z.string().min(1).max(512),
    side: z.enum(["html", "vue", "nuxt"]),
    scenario: z.string().min(1).max(128).optional(),
    through: z.coerce.number().int().positive().max(100).optional(),
    timeline: z.literal("1").optional(),
    variant: z.string().min(1).max(128).optional(),
    device: z.string().min(1).max(128).optional(),
    profile: z.string().min(1).max(64).optional(),
    element: z
      .string()
      .refine((value) => !!safeMarker(value))
      .optional(),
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
  catalog: () => Promise<{
    sections: CatalogSection[];
    viewports: Viewports;
    appRoutes?: string[];
  }>,
  onResult?: (selection: AuditSelection, result: AuditResult) => void,
  timeoutMs = 40_000,
) {
  let running: AbortSignal | undefined;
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
    if (running && !running.aborted) {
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
    const { timeline, ...requested } = parsed.data;
    const selection = { ...requested, device: requested.device ?? "desktop" };
    const disconnected = new AbortController();
    const signal = AbortSignal.any([
      disconnected.signal,
      AbortSignal.timeout(timeoutMs),
    ]);
    const disconnect = () => disconnected.abort();
    res.once("close", disconnect);
    running = signal;
    let browser: Browser | undefined;
    const run = async () => {
      const { sections, viewports, appRoutes } = await catalog();
      signal.throwIfAborted();
      const profile = selectProfile(viewports, requested.profile);
      selection.device = requested.device ?? profile?.device ?? "desktop";
      if (selection.side === "nuxt" && !appRoutes?.includes(selection.id)) {
        throw new Error(
          "Для проверки этого состояния нужен зарегистрированный маршрут в работающем Nuxt.",
        );
      }
      selection.fixture ??= profile?.fixture;
      const size = resolveSize(viewports, selection.device);
      if (!size) {
        res
          .writeHead(400)
          .end(JSON.stringify({ error: "Неизвестный размер окна." }));
        return;
      }
      const states = catalogStates(sections);
      const state = states.find(
        (s) => (frameId(s.file) ?? s.file) === selection.id,
      );
      const key = state?.values.join("/") ?? "";
      const scenario = state?.item.scenarios?.[key]?.find(
        (s) => s.id === selection.scenario,
      );
      if (
        timeline &&
        (!scenario?.timeline ||
          !scenario.htmlReplay ||
          selection.side !== "vue" ||
          selection.through)
      ) {
        throw new Error(
          "Нужен полный сценарий с интерактивным HTML и контрольными фазами.",
        );
      }
      if (selection.scenario || selection.through !== undefined) {
        if (
          !scenario ||
          (selection.through && selection.through > scenario.steps.length) ||
          (selection.fixture &&
            scenario.fixture &&
            selection.fixture !== scenario.fixture)
        ) {
          throw new Error(
            "Недоступный сценарий для выбранного фрейма и фикстуры",
          );
        }
        selection.fixture ??= scenario.fixture;
      }
      let checkpoint: AuditResult["checkpoint"];
      if (scenario && selection.side === "html" && !scenario.htmlReplay) {
        const through = selection.through ?? scenario.steps.length;
        const reference = scenarioCheckpoint(scenario, through);
        if (!reference) {
          throw new Error(
            "У шага нет контрольного HTML. Действия в макете не выполнялись.",
          );
        }
        checkpoint = { ...reference, through };
      }
      const active = checkpoint ? { ...selection, ...checkpoint } : selection;
      const source = checkpoint
        ? states.find((s) => frameId(s.file) === checkpoint.id)
        : state;
      const variants = source?.item.artifactTargets?.[source.values.join("/")];
      const target = active.variant
        ? variants?.find((t) => t.id === active.variant)
        : variants?.[0];
      if (active.variant && !target) {
        throw new Error("Нет такого варианта HTML");
      }
      const url = new URL(auditFrame(sections, active), new URL(base, origin));
      const [{ AxeBuilder }, { chromium }] = await Promise.all([
        import("@axe-core/playwright"),
        import("playwright"),
      ]);
      signal.throwIfAborted();
      browser = await chromium.launch({ timeout: 10_000 });
      if (signal.aborted) {
        await browser.close();
        signal.throwIfAborted();
      }
      const errors: string[] = [];
      const open = async (side: AuditSelection["side"]) => {
        const context = await browser!.newContext({
          ...captureContextOptions(size, profile),
          ...(timeline ? { reducedMotion: "no-preference" } : {}),
        });
        await installProfile(context, profile);
        // Перезагрузка Vite во время генерации каталога прерывает запуск axe.
        await context.routeWebSocket("**/*", () => undefined);
        await context.route("**/*", (route) => {
          const resource = new URL(route.request().url());
          if (
            resource.origin !== url.origin ||
            (timeline && /^\/api\//u.test(resource.pathname))
          ) {
            return route.abort();
          }
          return route.continue();
        });
        const page = await context.newPage();
        page.setDefaultTimeout(10_000);
        page.on("pageerror", (error) =>
          errors.push(error.message.slice(0, 200)),
        );
        const frame = { ...active, side };
        const destination =
          side === active.side
            ? url
            : new URL(auditFrame(sections, frame), new URL(base, origin));
        await openDesignState(page, destination, frame, target);
        return page;
      };
      if (timeline && scenario) {
        const capture = async (side: "html" | "vue") =>
          captureTimeline(await open(side), scenario, signal);
        const [html, vue] = await Promise.all([
          capture("html"),
          capture("vue"),
        ]);
        if (errors.length) {
          throw new Error("Ошибка при загрузке перехода: " + errors[0]);
        }
        return {
          mode: "timeline",
          scenario: scenario.id,
          title: scenario.title,
          sides: { html, vue },
        } satisfies TimelineResult;
      }
      const page = await open(active.side);
      await assertSafeCapture(page);
      const native =
        selection.side === "nuxt"
          ? page.locator("iframe[data-design-native]")
          : undefined;
      const surface = native?.contentFrame() ?? page;
      const marker =
        selection.element &&
        surface.locator('[data-design-element="' + selection.element + '"]');
      const count = marker ? await marker.count() : 0;
      const placement = marker
        ? count === 0
          ? "missing"
          : count !== 1
            ? "ambiguous"
            : (await marker.isVisible())
              ? "matched"
              : "hidden"
        : undefined;
      const scenarioResult =
        scenario && !checkpoint
          ? await runScenario(surface, scenario, selection.through, signal)
          : undefined;
      if (scenarioResult) {
        await settleDesignState(surface);
        await assertSafeCapture(page);
      }
      const result: AuditResult = await analyzeDesignState(
        AxeBuilder,
        page,
        active,
        {
          "aria-dialog-name": { enabled: true },
        },
      );
      if (native) {
        result.observedFrame = safeScreen(
          (await surface
            .locator("[data-design-screen]")
            .first()
            .getAttribute("data-design-screen")) ?? undefined,
        );
      }
      result.marker = placement;
      if (scenario) {
        await assertSafeCapture(page);
        result.checkpoint = checkpoint;
        result.scenarioResult = scenarioResult;
        result.screenshot =
          "data:image/jpeg;base64," +
          (
            await (native ?? page).screenshot({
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
      if (errors.length) {
        throw new Error("Ошибка при загрузке фрейма: " + errors[0]);
      }
      return result;
    };
    try {
      const result = await abortable(signal, run);
      signal.throwIfAborted();
      if (!result) {
        return;
      }
      if (result.mode !== "timeline") {
        onResult?.({ ...selection, ...result.checkpoint }, result);
      }
      res.end(JSON.stringify(result));
    } catch (error) {
      if (res.destroyed || res.writableEnded) {
        return;
      }
      const timedOut = error instanceof Error && error.name === "TimeoutError";
      res.writeHead(timedOut ? 504 : 422).end(
        JSON.stringify({
          error: timedOut
            ? "Проверка превысила отведённое время."
            : error instanceof Error
              ? error.message
              : String(error),
        }),
      );
    } finally {
      res.off("close", disconnect);
      if (running === signal) {
        running = undefined;
      }
      await browser?.close();
    }
  };
}
