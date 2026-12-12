import assert from "node:assert/strict";
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { arch, cpus, platform, release, totalmem } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { chromium, type Browser, type Page } from "playwright";
import { build, createServer } from "vite";

import { benchmarkBoards } from "./benchmark-board.mts";
import {
  checkBudgets,
  elapsed,
  summarize,
  type Metrics,
} from "./benchmark-metrics.mts";
import { benchmarkPilot } from "./benchmark-pilot.mts";
import { affected } from "../../../scripts/projects.mts";
import { requestDesignAudit } from "../src/auditRequest.ts";
import { exportDesign } from "../src/cli/export.mts";
import { projectVite } from "../src/project-vite.mts";
import { componentsPath } from "../src/workspace-config.mts";

const frontend = resolve(import.meta.dirname, "../../..");
const cache = join(frontend, ".cache");
const require = createRequire(import.meta.url);
const vue = require.resolve("vue/dist/vue.runtime.esm-bundler.js");
const app = "benchmark";
const state = (id: string, value: string) => `components/${id}/${value}`;

const { values } = parseArgs({
  options: {
    counts: { type: "string", default: "50,100,300" },
    runs: { type: "string", default: "3" },
    cycles: { type: "string", default: "20" },
    rows: { type: "string", default: "2000" },
    budget: { type: "string" },
    pilot: { type: "string" },
    next: { type: "string" },
    "catalog-only": { type: "boolean" },
    "board-only": { type: "boolean" },
  },
});
const counts = values.counts.split(",").map(Number);
const runs = Number(values.runs);
const cycles = Number(values.cycles);
const rows = Number(values.rows);
assert.ok(!values.next || values.pilot, "Для --next нужен --pilot");
assert.ok(
  [values.pilot, values["board-only"], values["catalog-only"]].filter(Boolean)
    .length <= 1,
  "Выберите один режим: --pilot, --catalog-only или --board-only",
);
for (const value of [...counts, runs, cycles, rows]) {
  assert.ok(
    Number.isSafeInteger(value) && value > 0,
    "Размеры и число повторов должны быть положительными целыми числами",
  );
}

function sample(edit = "") {
  return `<script setup lang="ts">import { ref } from 'vue';defineProps<{ label: string }>();const done=ref(false);</script>
    <template><p>{{ label }}${edit}</p><button data-design-element="activate" @click="done=true">Запустить</button><span data-design-element="done" v-if="done">Готово</span></template>`;
}

async function interact(page: Page) {
  const frame = page.frameLocator("iframe").first();
  await frame.getByRole("button", { name: "Запустить" }).click();
  await frame.getByText("Готово", { exact: true }).waitFor();
}

async function write(path: string, source: string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, source);
}

async function prepareFixture(root: string, count: number) {
  const project = join(root, "applications", app);
  const components = join(root, "packages/components");
  await write(
    join(project, "design.config.ts"),
    'export default { id: "benchmark", title: "Синтетический каталог" };',
  );
  await cp(
    join(frontend, componentsPath(frontend), "src/assets"),
    join(components, "src/assets"),
    { recursive: true },
  );
  await write(
    join(components, "src/plugin.ts"),
    "export const componentsPlugin = { install() {} };",
  );
  await write(
    join(components, "src/design-tokens.json"),
    JSON.stringify({
      breakpoints: {
        tablet: { $value: { value: 768, unit: "px" } },
        tablet_large: { $value: { value: 1024, unit: "px" } },
      },
    }),
  );
  await write(join(components, "scripts/prepare-design-system.mts"), "");
  const common = join(root, "opendesign/design-system");
  const contract = '{"components":[],"tokens":{}}';
  await write(join(root, ".cache/design-system.catalog.json"), contract);
  await write(join(common, "catalog.json"), contract);
  await write(join(common, "tokens.css"), "");
  await write(
    join(common, "components.html"),
    "<!doctype html><title>Образцы для HTML</title>",
  );
  await write(join(common, "samples.js"), "");
  const frames = [];
  for (let number = 1; number <= count; number++) {
    const name = `Sample${number}`;
    const id = `sample-${number}`;
    frames.push(state(id, "first"), state(id, "second"));
    await write(join(project, "app/components", name + ".vue"), sample());
    const descriptor = {
      group: `components/${id}`,
      section: "components",
      order: number,
      source: `../../app/components/${name}.vue`,
      title: name,
      description: "",
      scenarios: {
        second: [
          {
            id: "activate",
            title: "Нажать и проверить ответ",
            steps: [
              { action: "click", element: "activate" },
              { action: "visible", element: "done" },
            ],
          },
        ],
      },
      states: {
        first: { title: "Обычное", props: { label: `Обычное ${name}` } },
        second: { title: "Активное", props: { label: `Активное ${name}` } },
      },
    };
    await write(
      join(project, "design/frames", name + ".frames.ts"),
      "export default " + JSON.stringify(descriptor),
    );
  }
  await write(
    join(project, "opendesign/index.html"),
    '<!doctype html><title>Каталог</title><a href="opendesign-build/index.html">Витрина</a>',
  );
  await write(
    join(project, "opendesign/publish.json"),
    JSON.stringify({
      frames,
      catalog: [
        "design-system/catalog.json",
        "design-system/components.html",
        "design-system/samples.js",
      ],
      artifacts: {},
    }),
  );
  return project;
}

function viteConfig(root: string, id: string) {
  const config = projectVite(root, id);
  return {
    ...config,
    configFile: false as const,
    logLevel: "error" as const,
    resolve: {
      ...config.resolve,
      alias: [
        ...(Array.isArray(config.resolve?.alias) ? config.resolve.alias : []),
        { find: "vue", replacement: vue },
      ],
    },
    server: { host: "127.0.0.1", port: 0, fs: { allow: [frontend] } },
  };
}

async function benchmark(count: number, browser: Browser) {
  const root = await mkdtemp(join(cache, "opendesign-scale-"));
  const page = await browser.newPage();
  page.setDefaultTimeout(60_000);
  try {
    const project = await prepareFixture(root, count);
    const setup = viteConfig(root, app);
    const frame = page.frameLocator("iframe").first();
    const target = `Sample${count}`;
    const result = page
      .locator("#state-results")
      .getByRole("button", { name: new RegExp(`${target}.*Обычное`, "u") })
      .first();
    const normal = `Обычное ${target}`;
    const active = `Активное ${target}`;
    const heading = page.getByRole("heading", { name: "Витрина интерфейсов" });
    const coldStart = performance.now();
    const server = await createServer(setup);
    const measurements: Record<string, number> = {};
    try {
      await server.listen();
      const base = server.resolvedUrls!.local[0]!;
      await page.goto(base + "#frame=components/sample-1/first");
      await heading.waitFor();
      measurements.coldMs = Math.round(performance.now() - coldStart);
      await interact(page);
      measurements.interactiveMs = Math.round(performance.now() - coldStart);
      measurements.searchMs = await elapsed(async () => {
        await page
          .getByRole("searchbox", { name: "Поиск по состояниям" })
          .fill(target);
        await result.waitFor();
      });
      measurements.openMs = await elapsed(async () => {
        await result.click();
        await frame.getByText(normal, { exact: true }).waitFor();
      });
      measurements.switchMs = await elapsed(async () => {
        await page
          .getByRole("combobox", { name: "Состояние", exact: true })
          .selectOption("second");
        await frame.getByText(active, { exact: true }).waitFor();
      });
      const reopen = performance.now();
      measurements.reopenMs = await elapsed(async () => {
        await page.reload();
        await frame.getByText(active, { exact: true }).waitFor();
      });
      await interact(page);
      measurements.reopenInteractiveMs = Math.round(performance.now() - reopen);
      measurements.hmrMs = await elapsed(async () => {
        const file = join(project, "app/components", target + ".vue");
        await write(file, sample(" · правка"));
        await frame.getByText(active + " · правка", { exact: true }).waitFor();
      });
      measurements.auditMs = await elapsed(() =>
        requestDesignAudit(base, {
          id: state(`sample-${count}`, "second"),
          side: "vue",
          device: "desktop",
        }),
      );
      measurements.scenarioMs = await elapsed(async () => {
        const report = await requestDesignAudit(base, {
          id: state(`sample-${count}`, "second"),
          side: "vue",
          device: "desktop",
          scenario: "activate",
        });
        assert.ok(report.scenarioResult?.passed);
        assert.equal(report.scenarioResult.kind, "assertion");
      });
    } finally {
      await server.close();
    }
    const beforeExport = performance.now();
    measurements.buildMs = await elapsed(() => build(setup));
    const beforePublish = performance.now();
    const revision = exportDesign(root);
    measurements.publishMs = Math.round(performance.now() - beforePublish);
    measurements.exportMs = Math.round(performance.now() - beforeExport);
    const files = await readdir(revision, {
      recursive: true,
      withFileTypes: true,
    });
    const sizes = await Promise.all(
      files
        .filter((file) => file.isFile())
        .map((file) => stat(join(file.parentPath, file.name))),
    );
    measurements.exportBytes = sizes.reduce((sum, file) => sum + file.size, 0);
    assert.ok(measurements.exportBytes);
    return measurements;
  } finally {
    await page.close();
    await rm(root, { force: true, recursive: true });
  }
}

async function benchmarkProjects(browser: Browser) {
  const root = await mkdtemp(join(cache, "opendesign-graph-"));
  try {
    await prepareFixture(root, 1);
    const ids = [
      app,
      ...Array.from({ length: 6 }, (_, index) => `app-${index + 2}`),
    ];
    await write(
      join(root, "packages/components/package.json"),
      '{"name":"@benchmark/components"}',
    );
    await write(
      join(root, "packages/feature/package.json"),
      '{"name":"@benchmark/feature","dependencies":{"@benchmark/components":"workspace:*"}}',
    );
    for (const [index, id] of ids.entries()) {
      const directory = join(root, "applications", id);
      const dependencies =
        index < 3
          ? { "@benchmark/feature": "workspace:*" }
          : index < 5
            ? { "@benchmark/components": "workspace:*" }
            : {};
      await write(
        join(directory, "package.json"),
        JSON.stringify({ name: "@benchmark/" + id, dependencies }),
      );
      await write(
        join(directory, "design.config.ts"),
        "export default " + JSON.stringify({ id, title: id }),
      );
      await write(
        join(directory, "opendesign/publish.json"),
        '{"catalog":[],"artifacts":{}}',
      );
      await write(
        join(directory, "screens", `ProbeApp${index + 1}.vue`),
        `<script setup lang="ts">import {ref} from "vue";const text=ref("");</script>
         <template><p>${id}</p><input v-model="text" aria-label="Редактируемое значение" />
         ${index ? "" : `<table><tbody><tr v-for="i in ${rows}" :key="i"><td>Строка {{i}}</td></tr></tbody></table>`}
         </template>`,
      );
    }
    const graph = [];
    for (let i = 0; i < cycles; i++) {
      const graphMs = await elapsed(async () => {
        assert.deepEqual(
          [
            ...affected(root, ids, [
              "packages/components/src/Probe.vue",
            ]).keys(),
          ],
          ids.slice(0, 5),
        );
        assert.deepEqual(
          [...affected(root, ids, ["packages/feature/src/Probe.vue"]).keys()],
          ids.slice(0, 3),
        );
        assert.deepEqual(
          [
            ...affected(root, ids, [
              "applications/app-7/screens/Probe.vue",
            ]).keys(),
          ],
          ["app-7"],
        );
      });
      graph.push({ graphMs });
    }
    const code = join(root, "packages/design-catalog/src");
    await cp(resolve(import.meta.dirname, "../src"), code, { recursive: true });
    // У временного MCP собственный корень приложения, но зависимости того
    // же пакета. В pnpm они не обязаны быть подняты в frontend/node_modules.
    // Уровень frontend/.cache/<id> совпадает с frontend/packages/<пакет>,
    // поэтому сохраняются относительные ссылки внутри node_modules pnpm.
    await symlink(
      resolve(import.meta.dirname, "../node_modules"),
      join(root, "node_modules"),
      "junction",
    );
    const servers: Awaited<ReturnType<typeof createServer>>[] = [];
    try {
      const mcpMs = await elapsed(() =>
        Promise.all(
          ids.slice(0, 2).map(async (id, index) => {
            const server = await createServer(viteConfig(root, id));
            servers[index] = server;
            const client = new Client({ name: "benchmark", version: "1" });
            try {
              await server.listen();
              const base = server.resolvedUrls!.local[0]!;
              await client.connect(
                new StdioClientTransport({
                  command: process.execPath,
                  args: [
                    join(code, "cli/mcp.mts"),
                    "--app",
                    id,
                    "--showcase-url",
                    base,
                  ],
                }),
              );
              const result = await client.callTool({
                name: "search_design",
                arguments: { query: "ProbeApp", kind: "screen" },
              });
              const content = result.content as { text?: string }[];
              const { matches, app } = JSON.parse(content[0]!.text!);
              assert.equal(app, id);
              assert.equal(matches.length, 1);
              assert.equal(matches[0].id, `screens/probe-app${index + 1}`);
              assert.equal(
                new URL(matches[0].url).origin,
                new URL(base).origin,
              );
            } finally {
              await client.close();
            }
          }),
        ),
      );
      console.log(
        JSON.stringify({
          applications: ids.length,
          graph,
          mcpApps: servers.length,
          mcpMs,
        }),
      );
      const projects = servers.map((server, index) => {
        const editor = `screens/probe-app${index + 1}/default`;
        return {
          id: ids[index]!,
          base: server.resolvedUrls!.local[0]!,
          editor,
          sibling: index ? editor : "components/sample-1/first",
        };
      });
      return {
        ...summarize("projects", graph),
        ...summarize("projects", [{ mcpMs }]),
        ...(await benchmarkBoards(browser, projects, cycles, rows)),
      };
    } finally {
      await Promise.all(servers.map((server) => server.close()));
    }
  } finally {
    await rm(root, { force: true, recursive: true });
  }
}

await mkdir(cache, { recursive: true });
const browser = await chromium.launch();
const previous = process.env.DESIGN_APP;
process.env.DESIGN_APP = app;
try {
  const metrics: Metrics = {};
  console.log(
    JSON.stringify({
      browser: "Chromium " + browser.version(),
      node: process.version,
      os: [platform(), release(), arch()].join(" "),
      cpu: cpus()[0]?.model.trim(),
      threads: cpus().length,
      memoryBytes: totalmem(),
      counts: values["board-only"] || values.pilot ? [] : counts,
      runs,
      ...(values.pilot || values["catalog-only"] ? {} : { cycles, rows }),
    }),
  );
  if (values.pilot) {
    Object.assign(
      metrics,
      await benchmarkPilot(browser, values.pilot, runs, values.next),
    );
  } else {
    if (!values["board-only"]) {
      for (const count of counts) {
        const samples = [];
        for (let run = 1; run <= runs; run++) {
          const measurement = await benchmark(count, browser);
          console.log(
            JSON.stringify({
              components: count,
              states: count * 2,
              run,
              ...measurement,
            }),
          );
          samples.push(measurement);
        }
        Object.assign(metrics, summarize("catalog." + count, samples));
      }
    }
    if (!values["catalog-only"]) {
      Object.assign(metrics, await benchmarkProjects(browser));
    }
  }
  console.log(JSON.stringify({ metrics }));
  if (values.budget) {
    checkBudgets(metrics, JSON.parse(await readFile(values.budget, "utf8")));
  }
} finally {
  if (previous === undefined) {
    delete process.env.DESIGN_APP;
  } else {
    process.env.DESIGN_APP = previous;
  }
  await browser.close();
}
