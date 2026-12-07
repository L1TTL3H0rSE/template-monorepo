import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { ESLint } from "@typescript-eslint/utils/ts-eslint";
import pluginVue from "eslint-plugin-vue";
import tseslint from "typescript-eslint";
import vueParser from "vue-eslint-parser";

import boundaries from "../boundaries.mts";

const workspace = fileURLToPath(new URL("../../..", import.meta.url));
const manifest = (directory: string): { name: string } =>
  JSON.parse(
    readFileSync(resolve(workspace, directory, "package.json"), "utf8"),
  );
const api = manifest("packages/api").name;
const components = manifest("packages/components").name;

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
    'export { x } from "../../components/src/index";',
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

test("presentation boundary rejects Nuxt imports and auto-imports in nested Vue components", async () => {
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
    { filePath: "app/components/nested/PresentationProbe.vue" },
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

test("presentation boundary allows prototype scenario files only in frames", async () => {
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
  for (const [file, request, allowed] of [
    ["Probe.frames.ts", "home/scenarios.json", true],
    ["Probe.frames.ts", "characters/v2/scenarios.ts", true],
    ["Probe.frames.ts", "home/other.json", false],
    ["Probe.frames.ts", "home/nested/scenarios.json", false],
    ["Probe.ts", "home/scenarios.json", false],
  ] as const) {
    const [result] = await lint.lintText(
      `import scenarios from "../../../../opendesign/prototypes/${request}";`,
      { filePath: resolve(cwd, "app/components", file) },
    );
    assert.ok(result);
    assert.equal(
      result.errorCount,
      allowed ? 0 : 1,
      `${file}: ${request}: ${JSON.stringify(result.messages)}`,
    );
    if (!allowed) {
      assert.equal(result.messages[0]?.ruleId, "workspace/boundaries");
    }
  }
});
