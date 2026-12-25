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

import { readDecisions } from "./decisions.mts";
import { changedFrames } from "./impact.mts";
import { reviewResources } from "./review-assets.mts";
import { workspace } from "./workspace.mts";
import {
  acceptedChecks,
  checkKey,
  conditionsOf,
  readAccepted,
  restoreRevision,
  type Conditions,
} from "../accepted.mts";
import { auditFrame, analyzeDesignState } from "../accessibility.mts";
import {
  assertSafeCapture,
  captureContextOptions,
  installProfile,
  openDesignState,
  settleDesignState,
} from "../capture.mts";
import { evidenceIdentity, reviewVerdict } from "./review-verdict.mts";
import {
  attachLayout,
  explain,
  inspectLayout,
  reviewGroups,
} from "./semantic-review.mts";
import { coverage } from "../catalog/coverage.ts";
import { frameId } from "../model.ts";
import { selectProfile } from "../profiles.ts";
import { scenarioCheckpoint } from "../scenarios.ts";
import { archivedCatalog, workspaceProvenance } from "../snapshot.mts";
import { compareImages, visibleLayout } from "./visual-comparison.mts";
import { sourceFile } from "../resources.mts";
import { runScenario } from "../runScenario.mts";
import { stateChanges, stateConsumers } from "../state-migrations.mts";
import { exactSize, viewportRun, type Viewport } from "../viewports.ts";
import { reportHtml, type ReviewRow, type Capture } from "./review-report.mts";

const { values } = parseArgs({
  options: {
    app: { type: "string" },
    frame: { type: "string", multiple: true },
    changed: { type: "string", multiple: true },
    device: { type: "string", multiple: true },
    profile: { type: "string" },
    previous: { type: "string" },
    intent: { type: "string" },
    revision: { type: "string" },
    strict: { type: "boolean" },
    scenario: { type: "string" },
    through: { type: "string" },
    fixture: { type: "string" },
    variant: { type: "string" },
    area: { type: "string" },
    full: { type: "boolean" },
    inventory: { type: "boolean" },
  },
});
const project = workspace(
  fileURLToPath(new URL("../../../../", import.meta.url)),
  values.app,
  false,
);
const { id: app, root, directory } = project;
const site = join(root, "dist", "design", app);
const latest =
  values.revision ??
  (JSON.parse(readFileSync(sourceFile(site, "revisions.json"), "utf8"))
    .latest as string);
const intent = values.intent ?? "design";
if (intent !== "design" && intent !== "repair" && intent !== "adopt") {
  throw new Error("Укажите --intent design, repair или adopt.");
}
const repair = intent === "repair";
const adopt = intent === "adopt";
const pinned = intent !== "design";
if (pinned && !values.previous) {
  throw new Error(
    "Для " + intent + " укажите фиксированную версию --previous <sha256>.",
  );
}
if (values.previous && !/^[a-f0-9]{64}$/u.test(values.previous)) {
  throw new Error("Недопустимая базовая ревизия");
}
function loadArchive(revision: string) {
  restoreRevision(project, revision);
  const archive = archivedCatalog(root, app, revision);
  const resources = reviewResources(archive.files, (path) =>
    readFileSync(sourceFile(archive.dir, path)),
  );
  return { ...archive, resources };
}
const current = loadArchive(latest);
const profile = selectProfile(current.viewports, values.profile);
values.fixture ??= profile?.fixture;
type Archive = typeof current;
const missingBaseline =
  values.previous && !restoreRevision(project, values.previous)
    ? values.previous
    : undefined;
const previous =
  values.previous && !missingBaseline
    ? loadArchive(values.previous)
    : undefined;
const metadata = new Map(
  current.states.map((state) => {
    const row = coverage(state);
    return [row.id, row];
  }),
);
const {
  removed,
  retired,
  issues: migrationIssues,
  previousIds,
} = stateChanges(current, previous);
// При проверке двух архивов рабочая копия может относиться к третьей ревизии.
if (
  removed.length &&
  !values.revision &&
  current.provenance?.source === workspaceProvenance(root, app).source
) {
  migrationIssues.push(
    ...stateConsumers(root, app, removed, Object.keys(current.files)),
  );
}
if (
  values.changed?.length &&
  current.provenance?.source !== workspaceProvenance(root, app).source
) {
  throw new Error(
    "Локальные исходники отличаются от ревизии. Повторите экспорт или проверьте весь архив без --changed.",
  );
}
const candidates = values.changed?.length
  ? changedFrames(root, app, current.states, values.changed)
  : current.states.map((state) => {
      const row = coverage(state);
      return {
        id: row.id,
        app,
        paths: [],
        linked: [],
        causes: [],
        revisions: {
          app: current.provenance?.commit,
          library: current.provenance?.commit,
        },
        scenarios: row.scenarios,
        title: state.context + " · " + state.title,
        artifact: state.artifact,
        figma: state.item.figma?.[state.values.join("/")]?.map((ref) => ({
          node: ref.node,
          revision: ref.revision,
          approval: ref.approval?.source,
        })),
      };
    });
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
if (previous && profile) {
  const saved = selectProfile(previous.viewports, profile.id);
  if (JSON.stringify(saved) !== JSON.stringify(profile)) {
    throw new Error(
      "Параметры профиля изменились. Сравнение под разными условиями невозможно.",
    );
  }
}
const devices =
  values.device ?? (profile?.device ? [profile.device] : ["mobile", "desktop"]);
const dimensions = viewportRun(
  current.viewports,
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
const decisions = readDecisions(directory);
const accepted = acceptedChecks(readAccepted(directory));
const rows: ReviewRow[] = [];
const origin = "https://review.invalid";
function selection(version: Archive) {
  const selected = included[0]!.id;
  const id =
    version === previous ? (previousIds.get(selected) ?? selected) : selected;
  const state = version.states.find((s) => frameId(s.file) === id);
  const original =
    version === previous &&
    Object.entries(retired[id]?.scenarios ?? {}).find(
      ([, target]) =>
        target?.frame === selected && target.id === values.scenario,
    );
  const flow = values.scenario
    ? state?.item.scenarios?.[state.values.join("/")]?.find(
        (s) => s.id === (original ? original[0] : values.scenario),
      )
    : undefined;
  const through = values.through ? Number(values.through) : flow?.steps.length;
  const checkpoint = flow && scenarioCheckpoint(flow, through);
  const unavailable =
    !!values.scenario && (!flow || (!!through && through > flow.steps.length));
  return { flow, through, checkpoint, unavailable };
}
const currentSelection = selection(current);
const oldSelection = previous && selection(previous);
const { flow, checkpoint } = currentSelection;
if (currentSelection.unavailable) {
  throw new Error(
    current.legacy || !current.replayAvailable
      ? "Для этой ревизии не сохранён архив сценариев. Локальные шаги не подставляются."
      : "В этой ревизии нет выбранного сценария или шага.",
  );
}
if (pinned && previous && oldSelection?.unavailable) {
  throw new Error(
    previous.legacy || !previous.replayAvailable
      ? "Для базовой ревизии не сохранён архив сценариев. Текущие шаги не подставляются."
      : "В базовой ревизии нет выбранного сценария или шага.",
  );
}
if (flow && values.fixture && flow.fixture !== values.fixture) {
  throw new Error("Сценарий требует другую фикстуру");
}
const htmlFrame = checkpoint?.id;
const selectedFixture = flow?.fixture ?? values.fixture;
const scenariosDiffer =
  !!values.scenario &&
  !!previous &&
  JSON.stringify(oldSelection?.flow) !== JSON.stringify(flow);
async function capture(
  browser: Browser,
  version: Archive,
  initialId: string,
  side: "html" | "vue",
  viewport: Viewport,
  { flow, through, checkpoint }: ReturnType<typeof selection>,
): Promise<Capture> {
  const useCheckpoint = side === "html" && !flow?.htmlReplay;
  const id = useCheckpoint ? (checkpoint?.id ?? initialId) : initialId;
  const fixture =
    (useCheckpoint ? checkpoint?.fixture : undefined) ??
    flow?.fixture ??
    values.fixture;
  const variant =
    (useCheckpoint ? checkpoint?.variant : undefined) ?? values.variant;
  const state = version.states.find((s) => (frameId(s.file) ?? s.file) === id);
  if (
    !state ||
    (side === "vue" && !frameId(state.file)) ||
    (side === "html" && !state.artifact && frameId(state.file))
  ) {
    return { status: "missing" };
  }
  const targetId = flow?.htmlReplay ? initialId : (checkpoint?.id ?? initialId);
  const expected =
    targetId === id
      ? state
      : version.states.find((s) => frameId(s.file) === targetId);
  const target = expected?.item.artifactTargets?.[expected.values.join("/")];
  const targetVariant = flow?.htmlReplay
    ? values.variant
    : (checkpoint?.variant ?? values.variant);
  const selected = targetVariant
    ? target?.find((t) => t.id === targetVariant)
    : target?.[0];
  if (side === "html" && variant && !selected) {
    return { status: "missing" };
  }
  const context = await browser.newContext(
    captureContextOptions(viewport, profile),
  );
  const requested = new Set<string>();
  try {
    await installProfile(context, profile);
    const errors: string[] = [];
    await context.routeWebSocket("**/*", () => undefined);
    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      try {
        if (url.origin !== origin) {
          throw new Error("external");
        }
        const resource = decodeURIComponent(url.pathname.slice(1));
        const file = sourceFile(version.dir, resource);
        requested.add(resource);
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
      fixture,
      variant,
    });
    const url = new URL(
      path.replace(/^__design__\//u, "../"),
      origin + "/opendesign-build/",
    );
    await openDesignState(page, url, { id, side, fixture }, selected, {
      legacy: version.legacy,
    });
    const scenario =
      flow && (side === "vue" || flow.htmlReplay)
        ? await runScenario(page, flow, through)
        : undefined;
    if (scenario) {
      // После Escape кнопка под закрытым окном получает случайный :hover.
      // Фокус и действия уже записаны, для снимка убираем указатель с макета.
      await page.mouse.move(-1, -1);
      await settleDesignState(page);
    }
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
    await assertSafeCapture(page);
    const bounds = await area?.boundingBox();
    const [layout, measurements] = await Promise.all([
      visibleLayout(page, values.area),
      inspectLayout(page, values.area),
    ]);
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
    return attachLayout(
      {
        image,
        environment,
        layout,
        dependencies: hash(
          JSON.stringify({
            resources: version.resources(side, requested),
            selected,
            fixture,
            variant,
          }),
        ),
        bounds,
        markers,
        status: errors.length || scenario?.passed === false ? "failed" : "ok",
        scenario: scenario && {
          ...scenario,
          results: scenario.results.map((step) =>
            step.expected.action === "fill" || step.expected.action === "value"
              ? { ...step, expected: { ...step.expected, value: "…" } }
              : step,
          ),
        },
        errors,
        violations: audit.violations,
      },
      measurements,
    );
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
const diffPage = await browser?.newPage();
try {
  for (const entry of included) {
    for (const viewport of dimensions) {
      const { id } = entry;
      async function take(
        ver: Archive,
        side: "html" | "vue",
        selected: ReturnType<typeof selection>,
      ): Promise<Capture | undefined> {
        if (!browser) {
          return;
        }
        if (
          selected.unavailable ||
          (side === "html" &&
            selected.flow &&
            !selected.flow.htmlReplay &&
            !selected.checkpoint)
        ) {
          return { status: "missing" as const };
        }
        const source = ver === previous ? (previousIds.get(id) ?? id) : id;
        return capture(browser, ver, source, side, viewport, selected);
      }
      const [vue, html] = await Promise.all([
        take(current, "vue", currentSelection),
        take(current, "html", currentSelection),
      ]);
      const [oldVue, oldHtml] =
        previous && oldSelection
          ? await Promise.all([
              take(previous, "vue", oldSelection),
              take(previous, "html", oldSelection),
            ])
          : [];
      const expected = repair ? oldHtml : adopt ? oldVue : html;
      const actual = adopt ? html : vue;
      const comparison =
        diffPage && (await compareImages(diffPage, reviews, actual, expected));
      const designComparison =
        diffPage && (await compareImages(diffPage, reviews, oldHtml, html));
      const implementationComparison =
        diffPage && (await compareImages(diffPage, reviews, oldVue, vue));
      const identity = {
        app,
        id,
        viewport,
        engine,
        profile,
        intent,
        fixture: selectedFixture,
        scenario: values.scenario,
        through: values.through,
        variant: values.variant,
        area: values.area,
        full: values.full,
        captures: [vue, html, ...(pinned ? [expected] : [])].map((c) =>
          evidenceIdentity(c, !!comparison?.equal),
        ),
        flow,
        runner: 2,
      };
      const key = hash(JSON.stringify(identity));
      const decision = decisions[key];
      const params = new URLSearchParams({
        frame: id,
        device: exactSize(viewport),
      });
      if (profile) {
        params.set("profile", profile.id);
      }
      if (entry.artifact && (!htmlFrame || htmlFrame === id)) {
        params.set("compare", "1");
      }
      if (selectedFixture) {
        params.set("fixture", selectedFixture);
      }
      if (values.variant) {
        params.set("variant", values.variant);
      }
      if (
        repair &&
        previous &&
        oldHtml?.image &&
        (!htmlFrame || htmlFrame === id)
      ) {
        params.set("reference", previous.revision);
      }
      if (decision?.thread) {
        params.set("thread", decision.thread);
      }
      const href = "../rev/" + latest + "/index.html#" + params;
      const verdict = reviewVerdict({
        vue,
        html,
        oldVue,
        oldHtml,
        baseline: !!values.previous,
        intent,
        decision: decision?.result,
        purpose: metadata.get(id)!.purpose,
        comparison,
        designComparison,
        implementationComparison,
        legacy: current.legacy || (pinned && !!previous?.legacy),
        scenariosDiffer,
        checkpointMissing: !!flow && !flow.htmlReplay && !checkpoint,
        inventory: !browser,
      });
      const status = verdict.status;
      const conditions = {
        profile: profile?.id,
        fixture: selectedFixture,
        scenario: values.scenario,
        htmlFrame,
        through: values.through,
        variant: values.variant,
        area: values.area,
        full: values.full,
      };
      const base = accepted.get(
        checkKey({
          ...conditionsOf(conditions as Conditions),
          frame: id,
          device: viewport.width + "x" + viewport.height,
        }),
      );
      rows.push({
        key,
        href,
        entry,
        coverage: metadata.get(id)!,
        selection: conditions,
        accepted: base
          ? {
              revision: base.approval.revision,
              date: base.approval.date,
              owner: base.approval.owner,
              reason: base.approval.reason,
              previous: base.previous,
            }
          : metadata.get(id)!.purpose === "documentation"
            ? undefined
            : null,
        viewport,
        status,
        verdict,
        differences: {
          design: explain(oldHtml, html, designComparison?.equal),
          implementation: explain(oldVue, vue, implementationComparison?.equal),
          comparison: explain(expected, actual, comparison?.equal),
        },
        decision,
        vue,
        html,
        oldVue,
        oldHtml,
      });
      if (rows.length % 20 === 0 && browser) {
        console.error(
          "OpenDesign · " +
            rows.length +
            " / " +
            included.length * dimensions.length,
        );
      }
      if (values.strict ? verdict.strictFailure : verdict.rejected) {
        process.exitCode = 1;
      }
    }
  }
} finally {
  await browser?.close();
}
if (
  (values.strict || pinned) &&
  // Судьбу состояний вне выбранных кадров проверяет полный прогон.
  ((!values.frame && (removed.length || migrationIssues.length)) ||
    missingBaseline)
) {
  process.exitCode = 1;
}
const report = {
  profile,
  groups: reviewGroups(rows),
  app,
  removed,
  retired,
  migrationIssues,
  missingBaseline,
  intent,
  provenance: current.provenance,
  previousProvenance: previous?.provenance,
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
      verified: rows.filter((r) => r.verdict.verified).length,
      pending: rows.filter((r) => r.verdict.strictFailure).length,
      awaiting: rows.filter((r) => r.accepted === null).length,
      removed,
      retired,
      migrationIssues,
      report: join(reviews, name + ".html"),
      data: join(reviews, name + ".json"),
    },
    null,
    2,
  ),
);
