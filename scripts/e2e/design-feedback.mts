import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import type { BrowserType, Page } from "playwright";

import { command, freePort, launch, ready, removeOwned, stop, type RunningProcess } from "./runtime.mts";

const apiPath = "/design-feedback/v1/threads";
const attachmentPath = "/design-feedback/v1/attachments/";
const createFrame = "components/button/primary";
const listFrame = "screens/characters/list";
const profileId = "22222222-2222-2222-2222-222222222222";
const profileFrame = "screens/character-profile/edit";
const types: Record<string, string> = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "application/javascript",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

async function waitForFeedback(origin: string, revision: string, headers: Record<string, string>, signal: AbortSignal) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
  for (;;) {
    const response = await fetch(origin + apiPath + "?revision=" + revision, { headers, signal: deadline }).catch(() => undefined);
    if (response?.ok) {
      await response.json();
      return;
    }
    await delay(150, undefined, { signal: deadline });
  }
}

function popupParams(url: URL) {
  return new URLSearchParams(url.hash.slice(1));
}

function dock(page: Page) {
  return page.getByRole("complementary", { name: "Инструменты OpenDesign" });
}

async function submitProductDraft(page: Page, text: string) {
  const draft = dock(page).getByRole("form", { name: "Комментарий к интерфейсу" });
  await draft.getByLabel("Имя", { exact: true }).fill("Рецензент");
  await draft.getByLabel("Комментарий", { exact: true }).fill(text);
  await draft.getByRole("button", { name: "Отправить", exact: true }).click();
  const link = dock(page).getByRole("link", { name: /Открыть созданный тред/u });
  await link.waitFor();
  return new URL((await link.getAttribute("href"))!);
}

async function checkFeedbackIsolation(
  firstOrigin: string,
  firstHeaders: Record<string, string>,
  secondOrigin: string,
  secondToken: string,
  thread: { id: string; context: { showcaseRevision: string; frame: string; screen?: string }; comments: { attachmentId: string }[] },
  signal: AbortSignal,
) {
  const secondHeaders = { "X-Design-Feedback-Token": secondToken, Origin: secondOrigin };
  const first = (path: string) => fetch(firstOrigin + path, { headers: firstHeaders, signal });
  const second = (path: string, method?: string, payload?: object) => fetch(secondOrigin + path, {
    method,
    headers: {
      ...secondHeaders,
      ...(payload ? { "Content-Type": "application/json", "Idempotency-Key": randomUUID() } : {}),
    },
    body: payload ? JSON.stringify(payload) : undefined,
    signal,
  });
  const firstAttachment = attachmentPath + thread.comments[0]!.attachmentId;
  const png = await first(firstAttachment);
  assert.equal(png.status, 200);
  assert.equal(png.headers.get("content-type"), "image/png");
  await png.arrayBuffer();

  const list = apiPath + "?" + new URLSearchParams({
    revision: thread.context.showcaseRevision,
    frame: thread.context.screen ?? thread.context.frame,
  });
  const neighbor = await second(apiPath, "POST", {
    author: "Второй проект",
    text: "Комментарий соседнего проекта",
    context: thread.context,
  });
  assert.equal(neighbor.status, 201);
  const { id } = await neighbor.json() as { id: string };
  const firstList = await first(list);
  const secondList = await second(list);
  assert.equal(firstList.status, 200);
  assert.equal(secondList.status, 200);
  assert.deepEqual((await firstList.json() as { id: string }[]).map((item) => item.id), [thread.id]);
  assert.deepEqual((await secondList.json() as { id: string }[]).map((item) => item.id), [id]);

  const foreignThread = apiPath + "/" + thread.id;
  assert.equal((await second(foreignThread)).status, 404);
  assert.equal((await first(apiPath + "/" + id)).status, 404);
  const reply = { author: "Второй проект", text: "Ответ соседа" };
  const status = { status: "resolved" };
  assert.equal((await second(foreignThread + "/comments", "POST", reply)).status, 404);
  assert.equal((await second(foreignThread, "PATCH", status)).status, 404);
  assert.equal((await second(firstAttachment)).status, 404);

  const ownThread = apiPath + "/" + id;
  assert.equal((await second(ownThread + "/comments", "POST", reply)).status, 201);
  assert.equal((await second(ownThread, "PATCH", status)).status, 200);
  const own = await (await second(ownThread)).json();
  assert.equal(own.status, "resolved");
  assert.deepEqual(own.comments.map((item: { text: string }) => item.text), ["Комментарий соседнего проекта", reply.text]);
  const original = await (await first(foreignThread)).json();
  assert.equal(original.status, "open");
  assert.equal(original.comments.length, 1);
}

export async function smokeDesignFeedback(
  chromium: BrowserType,
  workspace: string,
  log: (stage: string) => string,
  signal: AbortSignal,
) {
  const frontend = join(workspace, "frontend");
  const web = join(frontend, "applications/web");
  const published = join(frontend, "dist/design/web");
  const run = join(frontend, "packages/design-catalog/src/cli/export.mts");
  await command(process.execPath, ["--input-type=module", "--eval",
    "const { exportDesign } = await import(process.argv[1]); exportDesign(process.cwd());",
    pathToFileURL(run).href,
  ], { cwd: frontend, env: { DESIGN_APP: "web", DESIGN_FEEDBACK_ENABLED: "true" }, log: log("feedback-publish"), signal });
  const { latest: revision } = JSON.parse(await readFile(join(published, "revisions.json"), "utf8")) as { latest: string };
  assert.match(revision, /^[a-f0-9]{64}$/u);

  const local = await mkdtemp(join(tmpdir(), "opendesign-feedback-"));
  const executable = join(local, process.platform === "win32" ? "feedback.exe" : "feedback");
  const credential = randomUUID();
  const token = randomUUID();
  const authorization = "Basic " + Buffer.from("reviewer:" + credential).toString("base64");
  const [pilotPort, feedbackPort, secondPort] = await Promise.all([freePort(), freePort(), freePort()]);
  const secondOrigin = "http://127.0.0.1:" + secondPort;
  const secondToken = randomUUID();
  let pilot: RunningProcess | undefined;
  let feedback: RunningProcess | undefined;
  let secondFeedback: RunningProcess | undefined;
  let browser: Awaited<ReturnType<BrowserType["launch"]>> | undefined;
  const abort = () => { browser?.close().catch(() => undefined); };
  signal.addEventListener("abort", abort, { once: true });
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname.startsWith("/catalog/")) {
      const filePath = url.pathname.endsWith("/") ? url.pathname + "index.html" : url.pathname;
      try {
        const file = resolve(published, decodeURIComponent(filePath.slice("/catalog/".length)));
        const path = relative(published, file);
        if (isAbsolute(path) || path === ".." || path.startsWith(".." + sep)) {
          res.writeHead(404).end();
          return;
        }
        const data = await readFile(file);
        res.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream" }).end(data);
      } catch {
        res.writeHead(404).end();
      }
      return;
    }
    const api = url.pathname.startsWith("/design-feedback/v1/");
    if (api && req.headers.authorization !== authorization) {
      res.writeHead(401, { "WWW-Authenticate": 'Basic realm="OpenDesign test"' }).end();
      return;
    }
    // При закрытии браузера или остановке сервиса сокет может оборваться
    // после отправки заголовков. Повторный writeHead обрушил бы весь прогон.
    const disconnected = () => {
      if (res.destroyed || res.writableEnded) return;
      if (res.headersSent) res.destroy();
      else res.writeHead(502).end();
    };
    const upstream = request({
      host: "127.0.0.1",
      port: api ? feedbackPort : pilotPort,
      method: req.method,
      path: url.pathname + url.search,
      headers: { ...req.headers, "x-design-feedback-token": api ? token : "" },
    }, (reply) => {
      reply.once("error", disconnected);
      if (res.destroyed || res.writableEnded) {
        reply.destroy();
        return;
      }
      res.writeHead(reply.statusCode ?? 502, reply.headers);
      reply.pipe(res);
    });
    upstream.once("error", disconnected);
    req.pipe(upstream);
  });

  try {
    await command("go", ["build", "-o", executable, "."], {
      cwd: join(workspace, "design-feedback"),
      env: { GOWORK: "off", GOTOOLCHAIN: "local", GOFLAGS: "-mod=readonly" },
      log: log("feedback-build"), signal,
    });
    const listening = once(server, "listening", { signal });
    server.listen(0, "127.0.0.1");
    await listening;
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const origin = "http://127.0.0.1:" + address.port;
    const headers = { Authorization: authorization };
    feedback = launch(executable, [], {
      cwd: local,
      env: {
        DESIGN_FEEDBACK_ADDR: "127.0.0.1:" + feedbackPort,
        DESIGN_FEEDBACK_ORIGIN: origin,
        DESIGN_FEEDBACK_TOKEN: token,
        DESIGN_FEEDBACK_DATA_DIR: join(local, "data"),
      },
      log: log("feedback-service"),
    });
    secondFeedback = launch(executable, [], {
      cwd: local,
      env: {
        DESIGN_FEEDBACK_ADDR: "127.0.0.1:" + secondPort,
        DESIGN_FEEDBACK_ORIGIN: secondOrigin,
        DESIGN_FEEDBACK_TOKEN: secondToken,
        DESIGN_FEEDBACK_DATA_DIR: join(local, "second-data"),
      },
      log: log("feedback-second-service"),
    });
    pilot = launch(process.execPath, [".output/server/index.mjs"], {
      cwd: web,
      env: {
        HOST: "127.0.0.1",
        PORT: String(pilotPort),
        NUXT_PUBLIC_API_PROVIDER: "mock",
        NUXT_PUBLIC_DESIGN_FEEDBACK_ENABLED: "true",
        NUXT_PUBLIC_DESIGN_FEEDBACK_API_BASE: "/design-feedback/v1",
        NUXT_PUBLIC_DESIGN_SHOWCASE_URL: origin + "/catalog/",
        NUXT_PUBLIC_DESIGN_SHOWCASE_REVISION: "",
        NUXT_PUBLIC_APP_BUILD_ID: "pilot-smoke",
      },
      log: log("feedback-pilot"),
    });
    await ready(origin + "/characters", pilot, signal);
    await Promise.all([
      waitForFeedback(origin, revision, headers, signal),
      waitForFeedback(secondOrigin, revision, { "X-Design-Feedback-Token": secondToken }, signal),
    ]);

    browser = await chromium.launch();
    signal.throwIfAborted();
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      httpCredentials: { username: "reviewer", password: credential },
    });
    const page = await context.newPage();
    const take = dock(page).getByRole("button", { name: "Выбрать компонент" });

    await page.goto(origin + "/characters");
    await page.locator('[data-design-screen="' + listFrame + '"]').waitFor();
    const screenLink = dock(page).getByRole("link", { name: "Открыть экран в OpenDesign" });
    await screenLink.waitFor();
    const screen = new URL((await screenLink.getAttribute("href"))!);
    assert.equal(screen.pathname, "/catalog/latest/index.html");
    assert.equal(popupParams(screen).get("frame"), listFrame);

    await take.click();
    await page.getByRole("link", { name: "Персонажи", exact: true }).first().press("Enter");
    await dock(page).getByRole("status").filter({ hasText: "Здесь нет привязки" }).waitFor();
    await take.click();
    const create = page.locator('[data-design-element="create-character"]');
    await create.press("Enter");
    const componentLink = dock(page).getByRole("link", { name: /Открыть фрейм элемента/u });
    assert.equal(popupParams(new URL((await componentLink.getAttribute("href"))!)).get("frame"), createFrame);
    await dock(page).getByRole("button", { name: "Закрыть", exact: true }).click();
    assert.ok(await create.evaluate((button) => button === document.activeElement));
    await take.click();
    await create.press("Enter");
    const thread = await submitProductDraft(page, "Пин на другом размере окна");
    const params = popupParams(thread);
    const id = params.get("thread");
    assert.ok(id);
    assert.equal(thread.pathname, "/catalog/rev/" + revision + "/index.html");
    assert.equal(params.get("frame"), listFrame);
    assert.equal(params.get("device"), "1440x900");

    await page.goto(thread.href);
    await page.getByRole("button", { name: /Комментарий · Vue · Пин на другом размере окна/u }).waitFor();
    await page.getByAltText("Снимок к комментарию").waitFor();
    assert.deepEqual(await page.frameLocator('iframe[data-feedback-side="vue"]').locator("body").evaluate((body) => {const view = body.ownerDocument.defaultView!; return [view.innerWidth, view.innerHeight];}), [1440, 900]);

    const saved = await (await fetch(origin + apiPath + "/" + id, { headers, signal })).json();
    assert.equal(saved.context.frame, createFrame);
    assert.equal(saved.context.screen, listFrame);
    assert.equal(saved.context.viewport.width, 1440);
    assert.ok(saved.comments[0].attachmentId);
    await checkFeedbackIsolation(origin, headers, secondOrigin, secondToken, saved, signal);
    const coverage = page.getByRole("dialog", { name: /Покрытие/u });
    const showCoverage = page.getByRole("button", { name: "Покрытие", exact: true });
    await showCoverage.click();
    await coverage.getByLabel("Пробелы в покрытии").selectOption("threads");
    const discussion = coverage.getByRole("link", { name: "Обсуждение · Открыт" });
    await discussion.waitFor();
    assert.equal(popupParams(new URL((await discussion.getAttribute("href"))!)).get("thread"), id);
    await discussion.click();
    const update = page.waitForResponse((response) =>
      response.request().method() === "PATCH" && response.url() === origin + apiPath + "/" + id,
    );
    await page.locator(".catalog-feedback").getByRole("combobox", { name: "Статус" }).selectOption("resolved");
    assert.equal((await update).status(), 200);
    await showCoverage.click();
    await coverage.getByLabel("Пробелы в покрытии").selectOption("");
    await coverage.getByRole("link", { name: "Обсуждение · Решён" }).waitFor();
    await coverage.getByLabel("Пробелы в покрытии").selectOption("threads");
    assert.equal(await coverage.locator("tbody tr").count(), 0);
    await coverage.getByRole("button", { name: "Закрыть" }).click();
    const legacy = await fetch(origin + apiPath, {
      method: "POST",
      headers: { ...headers, Origin: origin, "Content-Type": "application/json", "Idempotency-Key": randomUUID() },
      body: JSON.stringify({ author: "Рецензент", text: "Старый тред", context: { ...saved.context, state: "primary" } }),
      signal,
    });
    assert.equal(legacy.status, 201);
    const old = await legacy.json();
    const oldLink = new URL(thread);
    oldLink.hash = new URLSearchParams({ frame: createFrame, thread: old.id }).toString();
    await page.goto(oldLink.href);
    await page.waitForURL((url) => popupParams(url).get("frame") === listFrame);
    await page.getByText("Старый тред", { exact: true }).waitFor();

    await page.goto(origin + "/characters/" + profileId);
    await page.getByRole("button", { name: "Переименовать" }).click();
    await take.click();
    await page.getByRole("textbox", { name: "Имя персонажа" }).press("Enter");
    const profile = await submitProductDraft(page, "Замечание к Каспиану");
    const profileParams = popupParams(profile);
    assert.equal(profileParams.get("frame"), profileFrame);
    assert.equal(profileParams.get("fixture"), profileId);
    await page.goto(profile.href);
    const frame = page.frameLocator('iframe[data-feedback-side="vue"]');
    await frame.getByRole("heading", { name: "Каспиан Верт" }).waitFor();
    await page.getByRole("button", { name: /Комментарий · Vue · Замечание к Каспиану/u }).waitFor();
    const mark = page.getByRole("button", { name: "Отметить место" });
    const name = frame.getByRole("textbox", { name: "Имя персонажа" });
    await mark.click();
    await name.press("Enter");
    await page.getByRole("heading", { name: "Новый комментарий · Vue" }).waitFor();
    await page.getByRole("button", { name: "Отмена", exact: true }).click();
    assert.ok(await name.evaluate((input) => input === document.activeElement));
    await mark.click();
    await frame.getByText("Статус", { exact: true }).click();
    const catalogDraft = page.locator(".catalog-feedback__form").filter({
      has: page.getByRole("heading", { name: "Новый комментарий · Vue" }),
    });
    await catalogDraft.getByRole("textbox", { name: "Имя", exact: true }).fill("Рецензент");
    await catalogDraft.getByRole("textbox", { name: "Комментарий", exact: true }).fill("Координата из витрины");
    await catalogDraft.getByRole("button", { name: "Отправить", exact: true }).click();
    await page.getByRole("button", { name: /Комментарий · Vue · Координата из витрины/u }).waitFor();
    const coordinateId = popupParams(new URL(page.url())).get("thread");
    const coordinate = await (await fetch(origin + apiPath + "/" + coordinateId, { headers, signal })).json();
    assert.ok(coordinate.context.point);
    assert.deepEqual(coordinate.context.scroll, { x: 0, y: 0 });
    profileParams.set("fixture", "11111111-1111-1111-1111-111111111111");
    profile.hash = profileParams.toString();
    await page.goto(profile.href);
    await page.getByText(/Метка относится к другому набору данных/u).waitFor();
    assert.equal(await page.getByRole("button", { name: /Комментарий · Vue · Замечание к Каспиану/u }).count(), 0);
    return { revision, productViewport: 1440, showcaseViewport: 1440, legacyLinks: true, exactFixture: true, separateFeedback: true };
  } finally {
    signal.removeEventListener("abort", abort);
    await browser?.close();
    await Promise.all([stop(pilot), stop(feedback), stop(secondFeedback)]);
    if (server.listening) {
      await new Promise<void>((complete) => server.close(() => complete()));
    }
    removeOwned(tmpdir(), local);
  }
}
