import assert from "node:assert/strict";
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { chromium } from "playwright";
import { build, createServer } from "vite";

import { affected } from "../../../scripts/projects.mts";
import { requestDesignAudit } from "../src/auditRequest.ts";
import { exportDesign } from "../src/cli/export.mts";
import { projectVite } from "../src/project-vite.mts";

const frontend = resolve(import.meta.dirname, "../../..");
const cache = resolve(import.meta.dirname, "../.cache");
const require = createRequire(import.meta.url);
const vue = require.resolve("vue/dist/vue.runtime.esm-bundler.js");
const app = "benchmark";
const state = (id: string, value: string) => `components/${id}/${value}`;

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
    join(frontend, "packages/components/src/assets"),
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
    await write(
      join(project, "app/components", name + ".vue"),
      `<script setup lang="ts">defineProps<{ label: string }>();</script><template><p>{{ label }}</p></template>`,
    );
    const descriptor = {
      group: `components/${id}`,
      section: "components",
      order: number,
      source: `../../app/components/${name}.vue`,
      title: name,
      description: "",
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

async function elapsed(run: () => Promise<unknown>) {
  const start = performance.now();
  await run();
  return Math.round(performance.now() - start);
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

async function benchmark(
  count: number,
  browser: Awaited<ReturnType<typeof chromium.launch>>,
) {
  const root = await mkdtemp(join(cache, "opendesign-scale-"));
  const page = await browser.newPage();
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
      await page.goto(base);
      await heading.waitFor();
      measurements.coldMs = Math.round(performance.now() - coldStart);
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
      measurements.reopenMs = await elapsed(async () => {
        await page.reload();
        await frame.getByText(active, { exact: true }).waitFor();
      });
      measurements.hmrMs = await elapsed(async () => {
        const file = join(project, "app/components", target + ".vue");
        await write(
          file,
          '<script setup lang="ts">defineProps<{ label: string }>();</script><template><p>{{ label }} · правка</p></template>',
        );
        await frame.getByText(active + " · правка", { exact: true }).waitFor();
      });
      measurements.auditMs = await elapsed(() =>
        requestDesignAudit(base, {
          id: state(`sample-${count}`, "second"),
          side: "vue",
          device: "desktop",
        }),
      );
    } finally {
      await server.close();
    }
    let revision = "";
    measurements.exportMs = await elapsed(async () => {
      await build(setup);
      revision = exportDesign(root);
    });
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
    return { components: count, states: count * 2, ...measurements };
  } finally {
    await page.close();
    await rm(root, { force: true, recursive: true });
  }
}

async function benchmarkProjects() {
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
        `<template><p>${id}</p></template>`,
      );
    }
    const graphMs = await elapsed(async () => {
      assert.deepEqual(
        [...affected(root, ids, ["packages/components/src/Probe.vue"]).keys()],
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
    const code = join(root, "packages/design-catalog/src");
    await cp(resolve(import.meta.dirname, "../src"), code, { recursive: true });
    const mcpMs = await elapsed(() =>
      Promise.all(
        ids.slice(0, 2).map(async (id, index) => {
          const server = await createServer(viteConfig(root, id));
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
            assert.equal(new URL(matches[0].url).origin, new URL(base).origin);
          } finally {
            await client.close();
            await server.close();
          }
        }),
      ),
    );
    return { applications: ids.length, graphMs, mcpApps: 2, mcpMs };
  } finally {
    await rm(root, { force: true, recursive: true });
  }
}

await mkdir(cache, { recursive: true });
const browser = await chromium.launch();
const previous = process.env.DESIGN_APP;
process.env.DESIGN_APP = app;
try {
  for (const count of [50, 100]) {
    console.log(JSON.stringify(await benchmark(count, browser)));
  }
  console.log(JSON.stringify(await benchmarkProjects()));
} finally {
  if (previous === undefined) {
    delete process.env.DESIGN_APP;
  } else {
    process.env.DESIGN_APP = previous;
  }
  await browser.close();
}
