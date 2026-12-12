import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { checkPackages } from "./check-packages.mts";
import {
  affected,
  buildDependencies,
  changedFiles,
  pnpm,
} from "./projects.mts";
import { exportDesign } from "../packages/design-catalog/src/cli/export.mts";
import { prepareDesign } from "../packages/design-catalog/src/cli/prepare.mts";
import {
  workspace,
  appIds,
} from "../packages/design-catalog/src/cli/workspace.mts";
import { componentsPath } from "../packages/design-catalog/src/workspace-config.mts";

const root = fileURLToPath(new URL("../", import.meta.url));
const [command, ...args] = process.argv.slice(2);

function flag(name: string) {
  const index = args.indexOf(name);
  if (index < 0) {
    return;
  }
  const value = args[index + 1];
  if (!value || value.startsWith("-") || args.lastIndexOf(name) !== index) {
    throw new Error("Укажите одно значение " + name);
  }
  args.splice(index, 2);
  return value;
}

function cli(task: string) {
  execFileSync(
    process.execPath,
    [join(root, "packages/design-catalog/src/cli/" + task + ".mts"), ...args],
    { stdio: "inherit" },
  );
}

function vite(build: boolean) {
  pnpm(
    "--filter",
    "./packages/design-catalog",
    "exec",
    "vite",
    ...(build ? ["build"] : []),
    "--config",
    "vite.config.ts",
    ...(!build ? args : []),
  );
}

async function check(id: string, designOnly = false) {
  process.env.DESIGN_APP = id;
  await prepareDesign(root, id);
  pnpm("check:design");
  const filter: string = JSON.parse(
    readFileSync(join(root, "applications", id, "package.json"), "utf8"),
  ).name;
  const needed = buildDependencies(root, id);
  await checkPackages(new Set([...needed].map((dir) => join(root, dir))));
  if (designOnly) {
    pnpm("--filter", filter, "typecheck");
  } else {
    for (const task of ["lint", "typecheck", "test"]) {
      pnpm(
        "--filter",
        filter + "...",
        "--fail-if-no-match",
        "--if-present",
        task,
      );
    }
    pnpm("--filter", filter, "build");
  }
  vite(true);
  exportDesign(root);
}

async function main() {
  if (command === "build:components") {
    pnpm(
      "--filter",
      "./" + componentsPath(root),
      "--fail-if-no-match",
      "build:local",
    );
    return;
  }
  if (command === "app:new") {
    cli("app-new");
    return;
  }
  if (command === "check:affected") {
    const base = flag("--base") ?? process.env.GITHUB_BASE_REF;
    const files = changedFiles(root, base);
    const selected = affected(root, appIds(root), files);
    const designFrames = componentsPath(root) + "/design/";
    if (!selected.size) {
      console.log("Нет изменений во фронтенде.");
    }
    for (const [id, paths] of selected) {
      console.log(id, [...paths].join(", "));
      await check(
        id,
        [...paths].every(
          (path) =>
            path.startsWith(designFrames) ||
            /^(?:applications\/[^/]+\/(?:design|opendesign)\/|opendesign\/)/u.test(
              path,
            ),
        ),
      );
    }
    return;
  }
  // Явная витрина может принадлежать прошлой ревизии без локальной конфигурации.
  // Для dev принадлежность проекта MCP проверяет по маркеру рабочей копии.
  if (
    command === "design:mcp" &&
    args.some(
      (arg) => arg === "--showcase-url" || arg.startsWith("--showcase-url="),
    )
  ) {
    cli("mcp");
    return;
  }
  const selected = flag("--app") ?? process.env.DESIGN_APP;
  if (command === "design:prepare" && !selected) {
    await prepareDesign(root, "components", true);
    for (const id of appIds(root)) {
      await prepareDesign(root, id);
    }
    return;
  }
  const app = workspace(root, selected, command !== "build");
  const { id } = app;
  process.env.DESIGN_APP = id;
  if (command === "check") {
    if (id === "components") {
      await prepareDesign(root, id);
      pnpm("check:design");
      pnpm("--filter", "./" + componentsPath(root), "test");
      vite(true);
      exportDesign(root);
      return;
    }
    await check(id);
    return;
  }
  if (command === "build" || command === "dev" || command === "perf:bundle") {
    if (id === "components") {
      throw new Error(
        "Для дизайн-системы запустите pnpm design:dev --app components",
      );
    }
    buildDependencies(root, id);
    pnpm(
      "--filter",
      "./applications/" + id,
      command === "dev" ? "dev" : "build",
      ...(command === "perf:bundle" ? [] : args),
    );
    if (command === "perf:bundle") {
      execFileSync(
        process.execPath,
        [
          "scripts/report-client-assets.mts",
          join(app.directory, ".output/public/_nuxt"),
          ...args,
        ],
        { stdio: "inherit" },
      );
    }
    return;
  }
  if (command === "design:dev") {
    vite(false);
    return;
  }
  if (command === "build:opendesign" || command === "design:setup") {
    await prepareDesign(root, id);
    vite(true);
    if (command === "design:setup") {
      cli("setup");
    }
    return;
  }
  if (command === "design:prepare") {
    await prepareDesign(root, id, true);
    return;
  }
  if (command === "design:export" && args.length) {
    await prepareDesign(root, id, false, true);
  } else if (command !== "design:export") {
    await prepareDesign(root, id);
  }
  if (
    !command?.startsWith("design:") ||
    !["mcp", "new", "publish", "export", "implement"].includes(command.slice(7))
  ) {
    throw new Error("Неизвестная команда");
  }
  cli(command.slice(7));
}
try {
  await main();
} catch (error) {
  process.exitCode = 1;
  if (!(error as { status?: number }).status) {
    console.error((error as Error).message);
  }
}
