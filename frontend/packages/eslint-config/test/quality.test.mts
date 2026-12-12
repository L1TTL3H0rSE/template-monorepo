import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { ESLint } from "@typescript-eslint/utils/ts-eslint";
import pluginVue from "eslint-plugin-vue";
import tseslint from "typescript-eslint";
import vueParser from "vue-eslint-parser";

import boundaries, { uiPackage } from "../boundaries.mts";

const workspace = fileURLToPath(new URL("../../..", import.meta.url));
const manifest = (directory: string): { name: string } =>
  JSON.parse(
    readFileSync(resolve(workspace, directory, "package.json"), "utf8"),
  );
const api = manifest("packages/api").name;
const ui = uiPackage(workspace);
const components = manifest(ui).name;

test("workspace boundaries reject direct, relative, re-export, dynamic and type escapes", async () => {
  const cwd = resolve(workspace, "packages/shared");
  const lint = new ESLint({
    cwd,
    overrideConfigFile: true,
    overrideConfig: [
      {
        files: ["**/*.ts"],
        languageOptions: {
          parser: tseslint.parser,
          parserOptions: { tsconfigRootDir: cwd },
        },
      },
      boundaries(pathToFileURL(resolve(cwd, "eslint.config.mts")).href),
    ],
  });
  for (const code of [
    `import { x } from "${api}";`,
    `export { x } from "${components}";`,
    `export { x } from "../../../${ui}/src/index";`,
    `const x = import("${api}/src/private");`,
    `type X = import("${api}").X;`,
    "const x = import(name);",
  ]) {
    const [result] = await lint.lintText(code, {
      filePath: resolve(cwd, "src/violation.ts"),
    });
    assert.ok(result);
    assert.ok(
      result.messages.some((item) => item.ruleId === "workspace/boundaries"),
      code,
    );
  }
  const [valid] = await lint.lintText('import { ref } from "vue";', {
    filePath: resolve(cwd, "src/valid.ts"),
  });
  assert.ok(valid);
  assert.equal(valid.errorCount, 0);
});

test("real consumer configs reject a floating promise in source, tests and Vue", async () => {
  const consumers: [string, string[]][] = [
    [
      "packages/shared",
      ["src/data/useAsyncState.ts", "test/useAsyncState.test.ts"],
    ],
    [
      "applications/web",
      [
        "app/composables/useCharacterForm.ts",
        "test/unit/characters-store.test.ts",
        "app/app.vue",
        "vitest.config.ts",
      ],
    ],
  ];
  for (const [directory, filenames] of consumers) {
    const cwd = resolve(workspace, directory);
    const lint = new ESLint({ cwd });
    for (const filename of filenames) {
      const code = filename.endsWith(".vue")
        ? '<script setup lang="ts">Promise.resolve(1);</script>'
        : "Promise.resolve(1);";
      const [bad] = await lint.lintText(code, {
        filePath: resolve(cwd, filename),
      });
      assert.ok(bad);
      assert.ok(
        bad.messages.some(
          (item) =>
            item.ruleId === "@typescript-eslint/no-floating-promises" &&
            item.severity === 2,
        ),
        `${directory}/${filename}: ${JSON.stringify(bad.messages)}`,
      );
      const [voidResult] = await lint.lintText(
        code.replace("Promise.resolve(1);", "void Promise.resolve(1);"),
        { filePath: resolve(cwd, filename) },
      );
      assert.ok(voidResult);
      assert.ok(
        voidResult.messages.some(
          (item) => item.ruleId === "@typescript-eslint/no-floating-promises",
        ),
        `void bypass: ${filename}`,
      );
      const [good] = await lint.lintText(
        code.replace(
          "Promise.resolve(1);",
          "Promise.resolve(1).catch(console.error);",
        ),
        { filePath: resolve(cwd, filename) },
      );
      assert.ok(good);
      assert.ok(
        !good.messages.some(
          (item) =>
            item.ruleId === "@typescript-eslint/no-floating-promises" ||
            item.fatal,
        ),
        filename,
      );
    }
  }
});

test("presentation boundary rejects Nuxt imports and auto-imports in nested Vue screens", async () => {
  const cwd = resolve(workspace, "applications/web");
  const lint = new ESLint({
    cwd,
    overrideConfigFile: true,
    overrideConfig: [
      {
        files: ["**/*.vue"],
        languageOptions: {
          parser: vueParser,
          parserOptions: { parser: tseslint.parser, tsconfigRootDir: cwd },
        },
        plugins: { vue: pluginVue },
        rules: {
          "vue/no-undef-components": "error",
          "vue/no-undef-properties": ["error", { ignores: [] }],
        },
      },
      boundaries(pathToFileURL(resolve(cwd, "eslint.config.mts")).href),
    ],
  });
  const [result] = await lint.lintText(
    `<script setup lang="ts">
import { useRuntimeConfig } from "#imports";
import { useApi } from "~/api/api";
const config = useRuntimeConfig();
const route = useRoute();
</script>
<template>
  <NuxtImg :src="config.public.apiBaseUrl + route.path + useAppConfig().asset" />
</template>
`,
    { filePath: "screens/nested/PresentationProbe.vue" },
  );
  assert.ok(result);
  for (const name of ["#imports", "~/api/api", "useRoute"]) {
    assert.ok(
      result.messages.some(
        ({ ruleId, message }) =>
          ruleId === "workspace/boundaries" && message.includes(name),
      ),
      JSON.stringify(result.messages),
    );
  }
  assert.ok(
    result.messages.some(({ ruleId }) => ruleId === "vue/no-undef-components"),
  );
  assert.ok(
    result.messages.some(
      ({ ruleId, message }) =>
        ruleId === "vue/no-undef-properties" &&
        message.includes("useAppConfig"),
    ),
    JSON.stringify(result.messages),
  );
});

test("screens reject app, design, neighboring apps and frameworks while app uses screens", async (t) => {
  const cwd = resolve(workspace, "applications/web");
  const lint = new ESLint({
    cwd,
    overrideConfigFile: true,
    overrideConfig: [
      {
        files: ["**/*.ts"],
        languageOptions: {
          parser: tseslint.parser,
          parserOptions: { tsconfigRootDir: cwd },
        },
      },
      boundaries(pathToFileURL(resolve(cwd, "eslint.config.mts")).href),
    ],
  });
  const cases = [
    ["screens/Probe.ts", 'import "./../app/utils/marker";', 1],
    ["screens/Probe.ts", 'import "#screens/../app/utils/marker";', 1],
    ["screens/Probe.ts", 'import "#screens/../design/fixtures/example";', 1],
    ["screens/Probe.ts", 'import "~/contracts/example";', 1],
    ["screens/Probe.ts", 'import "pinia";', 1],
    ["screens/Probe.ts", 'import "@starter/api";', 1],
    ["screens/Probe.ts", 'export * from "../design/fixtures/example";', 1],
    [
      "screens/Probe.ts",
      'export * from "../../neighbor/screens/SomeScreen";',
      1,
    ],
    ["screens/Probe.ts", 'import("../opendesign/prototypes/scenarios");', 1],
    ["screens/Probe.ts", 'import("#screens/characters/model");', 0],
    ["app/pages/probe.ts", 'import "#screens/characters/model";', 0],
    ["app/pages/probe.ts", 'import "../../design/fixtures/example";', 1],
    ["app/pages/probe.ts", 'import "~~/opendesign/prototypes/scenarios";', 1],
    [
      "design/frames/probe.ts",
      'import "../../opendesign/prototypes/scenarios";',
      0,
    ],
  ] as const;
  for (const [filePath, code, errorCount] of cases) {
    const [result] = await lint.lintText(code, { filePath });
    assert.ok(result);
    assert.equal(
      result.errorCount,
      errorCount,
      JSON.stringify(result.messages),
    );
    assert.ok(
      result.messages.every(({ ruleId }) => ruleId === "workspace/boundaries"),
    );
  }
  const contracts = [
    [
      "screens reject a type import from shared",
      'import type { TableQuery } from "@starter/shared";',
      1,
    ],
    [
      "screens reject a value import from shared",
      'import { usePagination } from "@starter/shared";',
      1,
    ],
    [
      "screens allow a local type import",
      'import type { TableQuery } from "./model";',
      0,
    ],
  ] as const;
  for (const [name, code, errorCount] of contracts) {
    await t.test(name, async () => {
      const [result] = await lint.lintText(code, {
        filePath: "screens/nested/PresentationProbe.ts",
      });
      assert.ok(result);
      assert.equal(result.errorCount, errorCount);
      assert.deepEqual(
        result.messages.map(({ ruleId }) => ruleId),
        errorCount ? ["workspace/boundaries"] : [],
      );
    });
  }
});
