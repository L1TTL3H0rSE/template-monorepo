import { spawn } from "node:child_process";
import { once } from "node:events";
import { globSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, join, resolve } from "node:path";
import { finished } from "node:stream/promises";
import { run } from "node:test";
import { pathToFileURL } from "node:url";

import { affected, changedFiles } from "./projects.mts";
import { appIds } from "../packages/design-catalog/src/cli/workspace.mts";

const root = resolve(import.meta.dirname, "..");
const engine = join(root, "packages/design-catalog");
const reports = join(root, "dist/design/_checks");

// Обнаружение новых файлов не должно скрывать удаление обязательного сценария.
const required = {
  "accepted-browser.test.mts": 1,
  "artifact-preview-browser.test.mts": 1,
  "board-browser.test.mts": 2,
  "capture-browser.test.mts": 3,
  "catalog-browser.test.mts": 1,
  "comparison-browser.test.mts": 1,
  "dev-frames-browser.test.mts": 1,
  "element-source-browser.test.mts": 1,
  "inspection-browser.test.mts": 1,
  "playground-browser.test.mts": 6,
  "playground-tabs-browser.test.mts": 1,
  "profiles-browser.test.mts": 2,
  "run-scenario-browser.test.mts": 2,
  "shared-parameters-browser.test.mts": 1,
  "task-handoff-browser.test.mts": 1,
  "timeline-browser.test.mts": 2,
};

interface Result {
  file: string;
  success: boolean;
  counts: { passed: number; skipped: number; todo: number; cancelled: number };
}

export function checkSuite(files: string[], results: Result[]) {
  const expected = new Map(Object.entries(required));
  for (const file of files) {
    if (!expected.has(file)) {
      expected.set(file, 1);
    }
  }
  for (const [file, minimum] of expected) {
    const result = results.find((entry) => entry.file === file);
    if (!result) {
      throw new Error("Нет результата обязательных тестов " + file);
    }
    const { passed, skipped, todo, cancelled } = result.counts;
    if (!result.success || passed < minimum || skipped || todo || cancelled) {
      throw new Error(
        `${file}: ожидалось от ${minimum} тестов без пропусков, получено ${JSON.stringify(result.counts)}`,
      );
    }
  }
}

async function browser(app: string, signal: AbortSignal) {
  const require = createRequire(join(engine, "package.json"));
  const { createServer } = await import(
    pathToFileURL(require.resolve("vite")).href
  );
  process.env.DESIGN_APP = app;
  const server = await createServer({
    configFile: join(engine, "vite.config.ts"),
    logLevel: "error",
    server: {
      host: "127.0.0.1",
      port: 0,
      warmup: { clientFiles: ["./main.ts", "./frame.ts"] },
    },
  });
  const results: Result[] = [];
  const cases: { name: string; success: boolean }[] = [];
  let failure: string | undefined;
  const stop = () => void server.close();
  signal.addEventListener("abort", stop, { once: true });
  try {
    signal.throwIfAborted();
    await server.listen();
    const url = server.resolvedUrls.local[0];
    const response = await fetch(new URL("__design_project.json", url), {
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      redirect: "error",
    });
    const project = await response.json();
    if (!response.ok || project.id !== app || project.development !== true) {
      throw new Error("Не запущена dev-витрина " + app);
    }
    // Маршрут проекта отвечает ещё до сборки каталога, Vue и HTML-ресурсов.
    const probe = await require("playwright").chromium.launch();
    const close = () => probe.close().catch(console.error);
    signal.addEventListener("abort", close, { once: true });
    try {
      signal.throwIfAborted();
      const page = await probe.newPage();
      page.setDefaultTimeout(60000);
      page.on("pageerror", (error: Error) =>
        console.error("Загрузка витрины", app, error),
      );
      const isDemo = app === "web";
      const frame = isDemo
        ? "screens/characters/list"
        : "components/button/primary";
      await page.goto(new URL("#frame=" + frame + "&compare=1", url).href);
      const pair = page.locator(".preview__comparison iframe");
      for (const index of [0, 1]) {
        await pair
          .nth(index)
          .contentFrame()
          .getByRole(isDemo ? "heading" : "button", {
            name: isDemo ? "Персонажи" : "Действие",
            exact: true,
          })
          .waitFor();
      }
    } finally {
      signal.removeEventListener("abort", close);
      await probe.close();
    }
    process.env.OPENDESIGN_BROWSER_URL = url;
    const directory = join(engine, "test");
    const files = globSync("*-browser.test.mts", { cwd: directory }).sort();
    const stream = run({
      files: files.map((name) => join(directory, name)),
      concurrency: 1,
      signal,
      timeout: 120000,
    });
    stream.on("test:summary", ({ file, success, counts }) => {
      if (file) {
        results.push({ file: basename(file), success, counts });
      } else if (!success) {
        process.exitCode = 1;
      }
    });
    stream.on("test:pass", ({ name, skip, todo }) => {
      cases.push({ name, success: !skip && !todo });
      console.log(skip || todo ? "Пропуск" : "Пройден", name);
    });
    stream.on("test:fail", ({ name, details }) => {
      cases.push({ name, success: false });
      console.error(name, details.error);
    });
    stream.on("test:stderr", ({ message }) => process.stderr.write(message));
    await finished(stream.resume());
    signal.throwIfAborted();
    checkSuite(files, results);
  } catch (error) {
    failure = String(error);
    throw error;
  } finally {
    signal.removeEventListener("abort", stop);
    await server.close();
    writeFileSync(
      join(reports, app + ".json"),
      JSON.stringify({ app, failure, results, cases }, null, 2),
    );
  }
}

export function reviewArgs(app: string, files: string[]) {
  // Общий движок и состав публикации влияют даже на состояния без прямого импорта.
  const full =
    files.some(
      (file) =>
        file.startsWith("packages/design-catalog/") ||
        file.endsWith("/publish.json") ||
        (file.startsWith("applications/") &&
          !file.startsWith("applications/" + app + "/")),
    ) || files.join(" --changed=").length > 24000;
  return [
    "--app",
    app,
    "--strict",
    ...(full ? [] : files.map((file) => "--changed=" + file)),
  ];
}

// Обычная сверка сравнивает текущие стороны и пропускает их общий сдвиг.
// Его ловит вторая команда, у неё своя база для каждого принятого состояния.
export function reviewCommands(app: string, files: string[]) {
  const args = reviewArgs(app, files);
  return [
    ["review.mts", ...args],
    ["accept.mts", "check", ...args.filter((arg) => arg !== "--strict")],
  ];
}

async function main() {
  const [mode, base] = process.argv.slice(2);
  if ((mode !== "browser" && mode !== "review") || !base) {
    throw new Error("Запуск: node scripts/design-ci.mts browser|review <base>");
  }
  const files = changedFiles(root, base);
  const ids = appIds(root);
  if (!ids.length) {
    throw new Error("Нет приложений с design.config.ts для проверки витрины");
  }
  const targets = affected(root, ids, files);
  mkdirSync(reports, { recursive: true });
  const scope = Array.from(targets, ([app, paths]) => ({
    app,
    reasons: [...paths],
  }));
  console.log("Приложения и причины выбора", scope);
  writeFileSync(
    join(reports, "scope.json"),
    JSON.stringify({ base, scope }, null, 2),
  );
  const controller = new AbortController();
  const cancel = () => {
    process.exitCode = 1;
    controller.abort();
  };
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);
  for (const { app, reasons } of scope) {
    controller.signal.throwIfAborted();
    if (mode === "browser") {
      await browser(app, controller.signal);
    } else {
      for (const [script, ...args] of reviewCommands(
        app,
        files ? reasons : [],
      )) {
        const child = spawn(
          process.execPath,
          [join(engine, "src/cli", script!), ...args],
          { stdio: "inherit", signal: controller.signal },
        );
        const [code] = await once(child, "close");
        if (code !== 0) {
          process.exitCode = 1;
        }
      }
    }
  }
}

if (import.meta.main) {
  await main();
}
