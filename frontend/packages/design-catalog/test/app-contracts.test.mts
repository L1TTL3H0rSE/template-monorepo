import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

import { appComponentContractReader } from "../../components/scripts/read-component-contracts.mts";
import { missingAppProps } from "../src/appContractRequest.ts";

test("автоконтракт приложения обновляет обязательный prop и три модели без выполнения кода SFC", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "opendesign-app-contract-"));
  t.after(() => rmSync(folder, { force: true, recursive: true }));
  const file = join(folder, "Pager.vue");
  const config = join(folder, "tsconfig.json");
  const require = createRequire(import.meta.url);
  const vue = dirname(require.resolve("vue/package.json"));
  writeFileSync(
    config,
    JSON.stringify({
      compilerOptions: {
        strict: true,
        target: "ESNext",
        module: "ESNext",
        moduleResolution: "Bundler",
        paths: { vue: [vue] },
      },
      include: ["*.vue"],
    }),
  );
  const source = `<script setup lang="ts">
interface PagerProps {
  /** Количество элементов. */
  total: number;
  mode?: "one" | "all";
}
defineProps<PagerProps>();
defineModel<number>("page", { default: 1 });
defineModel<string>("search", { default: "" });
defineModel<string[]>("selected", { default: () => { throw new Error("Не запускать фабрику"); } });
</script>
<template><p /></template>`;
  writeFileSync(file, source);
  writeFileSync(
    join(folder, "Pager.contract.ts"),
    'throw new Error("Не исполнять дополнения приложения");',
  );
  const reader = appComponentContractReader(config);
  const metadata = reader.read(file);
  assert.deepEqual(metadata.models.map(({ prop }) => prop).sort(), [
    "page",
    "search",
    "selected",
  ]);
  assert.deepEqual(missingAppProps(metadata, {}), ["total"]);
  const required = metadata.props.find(({ name }) => name === "total");
  assert.equal(required?.description, "Количество элементов.");
  assert.deepEqual(
    metadata.props
      .find(({ name }) => name === "mode")
      ?.control?.options?.sort(),
    ["all", "one"],
  );
  reader.update(file, source.replace("total: number", "count: number"));
  assert.deepEqual(missingAppProps(reader.read(file), {}), ["count"]);
});
