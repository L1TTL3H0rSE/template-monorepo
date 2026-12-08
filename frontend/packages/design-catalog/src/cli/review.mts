import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { AxeBuilder } from "@axe-core/playwright";
import { chromium, type Browser } from "playwright";
import { z } from "zod";

import { changedFrames } from "./impact.mts";
import { workspace } from "./workspace.mts";
import { auditFrame, analyzeDesignState } from "../accessibility.mts";
import { coverage } from "../catalog/coverage.ts";
import { catalogStates } from "../catalog/states.ts";
import { frameId, type CatalogSection } from "../model.ts";
import { projectCatalog } from "../project-catalog.mts";
import { sourceFile } from "../resources.mts";
import { runScenario } from "../runScenario.mts";
import {
  exactSize,
  viewportRun,
  type Viewport,
  type Viewports,
} from "../viewports.ts";
import { reportHtml, type ReviewRow, type Capture } from "./review-report.mts";

const { values } = parseArgs({
  options: {
    app: { type: "string" },
    frame: { type: "string", multiple: true },
    changed: { type: "string", multiple: true },
    device: { type: "string", multiple: true },
    previous: { type: "string" },
    scenario: { type: "string" },
    through: { type: "string" },
    fixture: { type: "string" },
    variant: { type: "string" },
    area: { type: "string" },
    full: { type: "boolean" },
    inventory: { type: "boolean" },
  },
});
const {
  id: app,
  root,
  directory,
} = workspace(
  fileURLToPath(new URL("../../../../", import.meta.url)),
  values.app,
);
const site = join(root, "dist", "design", app);
const latest = JSON.parse(
  readFileSync(sourceFile(site, "revisions.json"), "utf8"),
).latest as string;
function archive(revision: string) {
  if (!/^[a-f0-9]{64}$/u.test(revision)) {
    throw new Error("Недопустимая ревизия");
  }
  const dir = join(site, "rev", revision);
  if (realpathSync(dir) !== dir) {
    throw new Error("Архив ведёт через ссылку");
  }
  const source = readFileSync(
    sourceFile(dir, "opendesign-build/catalog-data.js"),
    "utf8",
  );
  const data = /^window\.openDesignCatalog = (\{[\s\S]*\});\s*$/u.exec(source);
  if (!data) {
    throw new Error("Не удалось прочитать опубликованный каталог");
  }
  const { sections, viewports } = JSON.parse(data[1]!) as {
    sections: CatalogSection[];
    viewports?: Viewports;
  };
  return {
    dir,
    revision,
    sections,
    viewports,
    states: catalogStates(sections),
  };
}
const current = archive(latest);
const previous = values.previous ? archive(values.previous) : undefined;
const project = projectCatalog(root, app);
const metadata = new Map(
  current.states.map((state) => {
    const row = coverage(state);
    return [row.id, row];
  }),
);
const liveStates = new Map(
  catalogStates(project.sections).map((state) => [
    frameId(state.file) ?? state.file,
    state,
  ]),
);
const candidates = changedFrames(
  root,
  app,
  current.states,
  values.changed ?? [],
);
const included = candidates.filter(
  (entry) => !values.frame || values.frame.includes(entry.id),
);
if (
  !included.length ||
  values.frame?.some((id) => !included.some((row) => row.id === id))
) {
  throw new Error(
    "Нет опубликованных состояний для выбранных фильтров. Проверьте ID и запустите design:export",
  );
}
if (values.area && !/^[\w-]+$/u.test(values.area)) {
  throw new Error("Нужна метка data-design-element");
}
if (values.scenario && included.length !== 1) {
  throw new Error("Укажите один --frame для сценария");
}
const devices = values.device ?? ["mobile", "desktop"];
const dimensions = viewportRun(
  current.viewports ?? project.viewports,
  devices.length === 1 && (devices[0] === "boundaries" || devices[0] === "all")
    ? devices[0]
    : devices,
);
if (!dimensions.length) {
  throw new Error("Нет размеров для проверки");
}
if (
  values.through &&
  (!values.scenario || !/^[1-9]\d*$/u.test(values.through))
) {
  throw new Error("Укажите сценарий и номер шага");
}
const reviews = join(site, "reviews");
mkdirSync(reviews, { recursive: true });
if (realpathSync(reviews) !== reviews) {
  throw new Error("Недопустимый каталог отчётов");
}
const hash = (data: string | Buffer) =>
  createHash("sha256").update(data).digest("hex");
const decisionsFile = join(directory, "design/reviews.json");
const decisions: Record<
  string,
  NonNullable<ReviewRow["decision"]>
> = existsSync(decisionsFile)
  ? z
      .record(
        z.string().regex(/^[a-f\d]{64}$/u),
        z
          .object({
            owner: z.string().trim().min(1),
            thread: z
              .string()
              .regex(/^[\w-]{1,128}$/u)
              .optional(),
            reason: z.string().trim().min(1),
            result: z.enum(["Принято", "Исправить", "Исключение"]),
          })
          .strict(),
      )
      .parse(JSON.parse(readFileSync(decisionsFile, "utf8")))
  : {};
const rows: ReviewRow[] = [];
const origin = "https://review.invalid";
const scenarioState = values.scenario
  ? liveStates.get(included[0]!.id)
  : undefined;
const flow = scenarioState?.item.scenarios?.[
  scenarioState.values.join("/")
]?.find((s) => s.id === values.scenario);
if (values.scenario && !flow) {
  throw new Error("Сценарий не зарегистрирован");
}
if (flow && values.fixture && flow.fixture !== values.fixture) {
  throw new Error("Сценарий требует другую фикстуру");
}
const through = values.through ? Number(values.through) : flow?.steps.length;
if (flow && through && through > flow.steps.length) {
  throw new Error("Нет такого шага");
}
const htmlFrame = through ? flow?.steps[through - 1]?.htmlFrame : undefined;
const selectedFixture = flow?.fixture ?? values.fixture;
async function capture(
  browser: Browser,
  version: ReturnType<typeof archive>,
  id: string,
  side: "html" | "vue",
  viewport: Viewport,
): Promise<Capture> {
  const state = version.states.find((s) => (frameId(s.file) ?? s.file) === id);
  if (
    !state ||
    (side === "vue" && !frameId(state.file)) ||
    (side === "html" && !state.artifact && frameId(state.file))
  ) {
    return { status: "missing" };
  }
  const target = state.item.artifactTargets?.[state.values.join("/")];
  const selected = values.variant
    ? target?.find((t) => t.id === values.variant)
    : target?.[0];
  if (side === "html" && values.variant && !selected) {
    return { status: "missing" };
  }
  const context = await browser.newContext({
    viewport,
    serviceWorkers: "block",
    locale: "ru-RU",
    timezoneId: "UTC",
    reducedMotion: "reduce",
  });
  try {
    const errors: string[] = [];
    await context.routeWebSocket("**/*", () => undefined);
    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      try {
        if (url.origin !== origin) {
          throw new Error("external");
        }
        const file = sourceFile(
          version.dir,
          decodeURIComponent(url.pathname.slice(1)),
        );
        await route.fulfill({ path: file });
      } catch {
        errors.push(url.origin === origin ? url.pathname : "Внешний ресурс");
        await route.abort();
      }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(7500);
    page.on("pageerror", (error) => errors.push(error.message.slice(0, 200)));
    const path = auditFrame(version.sections, {
      id,
      side,
      device: exactSize(viewport),
      fixture: flow?.fixture ?? values.fixture,
      variant: values.variant,
    });
    const url = new URL(
      path.replace(/^__design__\//u, "../"),
      origin + "/opendesign-build/",
    );
    if (side === "html" && selected?.clock) {
      await page.clock.setFixedTime(new Date(selected.clock));
    }
    await page.goto(url.href);
    if (side === "vue") {
      await page.locator("#frame > *").first().waitFor({ state: "attached" });
      if (
        await page.getByRole("heading", { name: "Фрейм недоступен" }).count()
      ) {
        throw new Error("Фрейм недоступен");
      }
    } else if (selected?.ready) {
      await page
        .locator('[data-design-ready="' + selected.ready + '"]')
        .waitFor({ state: "attached", timeout: selected.timeoutMs ?? 7500 });
    }
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise<void>((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r())),
      );
    });
    const scenario =
      side === "vue" && flow
        ? await runScenario(
            page,
            flow,
            values.through ? Number(values.through) : undefined,
          )
        : undefined;
    const area = values.area
      ? page.locator('[data-design-element="' + values.area + '"]')
      : null;
    if (area && (await area.count()) !== 1) {
      throw new Error("Нужна ровно одна область " + values.area);
    }
    const environment = await page.evaluate(() => ({
      fonts: [...document.fonts]
        .filter((font) => font.status === "loaded")
        .map((font) => font.family + " " + font.weight),
      scroll: [scrollX, scrollY],
      width: document.documentElement.scrollWidth,
      height: document.documentElement.scrollHeight,
      animations: document
        .getAnimations()
        .filter((a) => a.playState === "running").length,
    }));
    const bounds = await area?.boundingBox();
    const screen = area
      ? await area.screenshot({ animations: "disabled" })
      : await page.screenshot({
          animations: "disabled",
          fullPage: values.full,
        });
    const image = hash(screen) + ".png";
    const pathImage = join(reviews, image);
    if (!existsSync(pathImage)) {
      writeFileSync(pathImage, screen, { flag: "wx" });
    }
    const audit = await analyzeDesignState(AxeBuilder, page, { id, side });
    const markers = await page
      .locator("[data-design-frame]")
      .evaluateAll((nodes) => [
        ...new Set(
          nodes
            .filter((n) => n.getClientRects().length)
            .map((n) => n.getAttribute("data-design-frame")),
        ),
      ]);
    return {
      image,
      environment,
      bounds,
      markers,
      status: errors.length || scenario?.passed === false ? "failed" : "ok",
      scenario,
      errors,
      violations: audit.violations,
    };
  } catch (error) {
    return {
      status: "failed",
      errors: [String(error).replaceAll(version.dir, "").slice(0, 600)],
    };
  } finally {
    await context.close();
  }
}
const browser = values.inventory ? undefined : await chromium.launch();
const engine = browser?.version();
try {
  for (const entry of included) {
    for (const viewport of dimensions) {
      const { id } = entry;
      const take = (ver: typeof current, side: "vue" | "html") =>
        browser
          ? capture(
              browser,
              ver,
              side === "html" ? (htmlFrame ?? id) : id,
              side,
              viewport,
            )
          : undefined;
      const vue = await take(current, "vue");
      const html = await take(current, "html");
      const oldVue = previous ? await take(previous, "vue") : undefined;
      const oldHtml = previous ? await take(previous, "html") : undefined;
      const identity = {
        app,
        id,
        viewport,
        engine,
        revision: latest,
        previous: previous?.revision,
        fixture: selectedFixture,
        scenario: values.scenario,
        through: values.through,
        variant: values.variant,
        area: values.area,
        full: values.full,
        images: [vue, html, oldVue, oldHtml].map((c) => [
          c?.image,
          c?.environment,
          c?.bounds,
        ]),
        scenarioSteps: vue?.scenario?.results.map((s) => s.expected),
      };
      const key = hash(JSON.stringify(identity));
      const decision = decisions[key];
      const params = new URLSearchParams({
        frame: id,
        device: exactSize(viewport),
      });
      if (entry.artifact && (!htmlFrame || htmlFrame === id)) {
        params.set("compare", "1");
      }
      if (selectedFixture) {
        params.set("fixture", selectedFixture);
      }
      if (values.variant) {
        params.set("variant", values.variant);
      }
      if (previous && oldHtml?.image && (!htmlFrame || htmlFrame === id)) {
        params.set("reference", previous.revision);
      }
      if (decision?.thread) {
        params.set("thread", decision.thread);
      }
      const href = "../rev/" + latest + "/index.html#" + params;
      const unchanged =
        !!previous &&
        vue?.image === oldVue?.image &&
        html?.image === oldHtml?.image;
      const issues = [vue, html, oldVue, oldHtml].some(
        (c) => c?.status === "failed" || c?.violations?.length,
      );
      const status = issues
        ? "Ошибка"
        : !browser
          ? "Инвентаризация"
          : decision?.owner && decision.reason
            ? decision.result
            : html?.status === "missing"
              ? "Нет HTML"
              : vue?.status === "missing"
                ? "Нет Vue"
                : unchanged
                  ? "Без изменений"
                  : html?.image === vue?.image
                    ? "Совпадает"
                    : "На ревью";
      rows.push({
        key,
        href,
        entry,
        coverage: metadata.get(id)!,
        selection: {
          fixture: selectedFixture,
          scenario: values.scenario,
          htmlFrame,
          through: values.through,
          variant: values.variant,
          area: values.area,
          full: values.full,
        },
        viewport,
        status,
        decision,
        vue,
        html,
        oldVue,
        oldHtml,
      });
      if (issues || status === "Исправить") {
        process.exitCode = 1;
      }
    }
  }
} finally {
  await browser?.close();
}
const report = {
  app,
  revision: latest,
  previous: previous?.revision,
  engine,
  rows,
};
const json = JSON.stringify(report, null, 2);
const template = reportHtml(report);
const name = hash(json + template);
const html = template.replaceAll(
  '<a href="../rev/' + latest + "/index.html#",
  '<a href="../rev/' + latest + "/index.html#report=" + name + "&amp;",
);
for (const [ext, source] of [
  ["json", json],
  ["html", html],
] as const) {
  const path = join(reviews, name + "." + ext);
  if (!existsSync(path)) {
    writeFileSync(path, source, { flag: "wx" });
  }
}
console.log(
  JSON.stringify(
    {
      app,
      states: included.length,
      checks: rows.length,
      report: join(reviews, name + ".html"),
      data: join(reviews, name + ".json"),
    },
    null,
    2,
  ),
);
