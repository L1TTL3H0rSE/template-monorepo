import assert from "node:assert/strict";

import type { Browser, Page } from "playwright";

import { elapsed, summarize } from "./benchmark-metrics.mts";

const sizes = [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
];
const cards = 24;
type Project = { id: string; base: string; editor: string; sibling: string };

// Считаем только пользовательские миры страницы. Playwright также создаёт
// собственные контексты для поиска элементов и ожиданий.
async function monitor(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const contexts = new Set<number>();
  cdp.on("Runtime.executionContextCreated", ({ context }) => {
    if ((context.auxData as { isDefault?: boolean })?.isDefault) {
      contexts.add(context.id);
    }
  });
  cdp.on("Runtime.executionContextDestroyed", ({ executionContextId }) =>
    contexts.delete(executionContextId),
  );
  cdp.on("Runtime.executionContextsCleared", () => contexts.clear());
  await cdp.send("Runtime.enable");
  async function listeners(expression: string) {
    const { result } = await cdp.send("Runtime.evaluate", {
      expression,
      objectGroup: "board",
    });
    const events = await cdp.send("DOMDebugger.getEventListeners", {
      objectId: result.objectId!,
      depth: 1,
    });
    return events.listeners.length;
  }
  const alive = () => ({
    frames: page.frames().length - 1,
    contexts: contexts.size,
    workers: page.workers().length + page.context().serviceWorkers().length,
  });
  async function sample() {
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await cdp.send("Runtime.discardConsoleEntries");
    await cdp.send("HeapProfiler.collectGarbage");
    const { usedSize } = await cdp.send("Runtime.getHeapUsage");
    const { jsEventListeners, nodes, documents } = await cdp.send(
      "Memory.getDOMCounters",
    );
    const topListeners =
      (await listeners("window")) + (await listeners("document"));
    await cdp.send("Runtime.releaseObjectGroup", { objectGroup: "board" });
    return {
      ...alive(),
      heapBytes: usedSize,
      nodes,
      documents,
      listeners: jsEventListeners,
      topListeners,
    };
  }
  return { alive, sample };
}

function fixture({ id, editor, sibling }: Project) {
  const board = {
    version: 1,
    title: "Сравнение размеров",
    app: id,
    selected: "card-0",
    items: Array.from({ length: cards }, (_, i) => ({
      key: "card-" + i,
      id: i === 0 ? editor : sibling,
      side: "vue",
      ...sizes[i % sizes.length],
    })),
  };
  return {
    name: id + ".board.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(board)),
  };
}

async function session(page: Page, project: Project, rows: number) {
  const resources = await monitor(page);
  const open = page.getByRole("button", { name: "Доска", exact: true });
  const dialog = page.getByRole("dialog", { name: "Доска макетов" });
  const items = dialog.locator(".board__grid > li");
  const selected = dialog.locator(".board__grid > li.is-picked");
  const frame = selected.frameLocator("iframe");
  const input = frame.getByLabel("Редактируемое значение");
  const note = dialog.getByLabel("Заметка к кадру 1", { exact: true });
  const close = async () => {
    await dialog.getByRole("button", { name: "Закрыть доску" }).click();
    await dialog.waitFor({ state: "detached" });
  };
  const coldMs = await elapsed(async () => {
    await page.goto(project.base);
    await open.click();
    await dialog.locator("input[type=file]").setInputFiles(fixture(project));
    await input.waitFor();
    assert.equal(await items.count(), cards);
    await close();
  });
  await open.click();
  await input.fill("Проба");
  await note.fill("Проба");
  await note.fill("");
  await close();
  const initial = await resources.sample();
  const timings: Record<string, number>[] = [];
  const closed: (typeof initial)[] = [];
  async function edit(cycle: number) {
    const draft = project.id + "-" + cycle;
    const switchMs = await elapsed(() => page.bringToFront());
    const openMs = await elapsed(async () => {
      await open.click();
      await input.fill(draft);
      assert.equal(
        await note.inputValue(),
        cycle === 1 ? "" : project.id + "-" + (cycle - 1),
      );
      await note.fill(draft);
    });
    const tableMs = rows
      ? await elapsed(async () => {
          const last = frame.locator("tbody tr:last-child");
          await last.scrollIntoViewIfNeeded();
          assert.equal(await last.innerText(), "Строка " + rows);
        })
      : undefined;
    const scrollMs = await elapsed(async () => {
      await dialog.evaluate((node) => {
        node.scrollTop = node.scrollHeight;
      });
      await items
        .last()
        .frameLocator("iframe")
        .locator('[data-design-render="ready"]')
        .waitFor({ state: "attached" });
    });
    const { frames, workers, contexts } = resources.alive();
    const pinned = await selected.locator("iframe").count();
    assert.ok(frames < cards, "Вне экрана поднялись все карточки");
    timings.push({
      switchMs,
      openMs,
      ...(tableMs !== undefined ? { tableMs } : {}),
      scrollMs,
      frames,
      workers,
      contexts,
    });
    return { draft, pinned };
  }
  async function finish({ draft, pinned }: Awaited<ReturnType<typeof edit>>) {
    await page.bringToFront();
    await dialog.evaluate((node) => {
      node.scrollTop = 0;
    });
    assert.equal(
      await input.inputValue(),
      draft,
      "При прокрутке потерялся ввод в выбранной карточке",
    );
    assert.equal(pinned, 1, "Выбранный кадр был выгружен");
    const closeMs = await elapsed(close);
    timings.at(-1)!.closeMs = closeMs;
    const final = await resources.sample();
    closed.push(final);
    for (const key of ["frames", "workers", "contexts"] as const) {
      assert.equal(
        final[key],
        initial[key],
        `${project.id}: ${key} после закрытия доски`,
      );
    }
  }
  function report() {
    console.log(
      JSON.stringify({
        board: project.id,
        cards,
        sizes,
        rows,
        coldMs,
        initial,
        timings,
        closed,
      }),
    );
    for (const key of ["listeners", "topListeners"] as const) {
      const samples = [initial, ...closed].map((snapshot) => snapshot[key]);
      const increasing = samples.every(
        (value, i) => !i || samples[i - 1]! <= value,
      );
      const growth = new Set(samples).size;
      assert.ok(
        !increasing || growth <= 2,
        `${project.id}: накапливаются ${key}: ${samples}`,
      );
    }
    return {
      ...summarize("board." + project.id, timings),
      ...summarize("closed." + project.id, closed),
    };
  }
  return { edit, finish, report };
}

export async function benchmarkBoards(
  browser: Browser,
  projects: Project[],
  cycles: number,
  rows: number,
) {
  const baseline = browser.contexts().length;
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  try {
    const sessions = [];
    for (const [index, project] of projects.entries()) {
      sessions.push(
        await session(await context.newPage(), project, index ? 0 : rows),
      );
    }
    for (let cycle = 1; cycle <= cycles; cycle++) {
      const drafts = [];
      for (const app of sessions) {
        drafts.push({ app, state: await app.edit(cycle) });
      }
      for (const { app, state } of drafts) {
        await app.finish(state);
      }
    }
    return Object.assign({}, ...sessions.map((app) => app.report()));
  } finally {
    await context.close();
    assert.equal(browser.contexts().length, baseline);
  }
}
