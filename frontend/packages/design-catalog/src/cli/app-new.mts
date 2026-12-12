import { execFileSync } from "node:child_process";
import { existsSync, globSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { prepareDesign } from "./prepare.mts";
import { createFiles, json, manifest, screenFiles } from "./scaffold.mts";
import { assertAppId } from "./workspace.mts";
import { componentsPath } from "../workspace-config.mts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { title: { type: "string" } },
});
const [id] = positionals;
if (!id || positionals.length !== 1) {
  throw new Error("Запуск: pnpm app:new billing [--title Биллинг]");
}
assertAppId(id);
const root = realpathSync(process.cwd());
const directory = join(root, "applications", id);
if (existsSync(directory)) {
  throw new Error("Папка уже существует: " + directory);
}
const title = values.title?.trim() || id;
const shared = join(root, "opendesign");
const read = (file: string) => readFileSync(join(shared, file), "utf8");
const pkg = (name: string) => manifest(join(root, "packages", name)).name;
const ui = manifest(join(root, componentsPath(root))).name;
const scope = /^(@[^/]+)\/[^/]+$/u.exec(ui)?.[1];
const name = scope ? scope + "/" + id : id;
for (const file of globSync(
  ["applications/*/package.json", "packages/*/package.json"],
  { cwd: root },
)) {
  if (
    manifest(join(root, file, "..")).name.toLowerCase() === name.toLowerCase()
  ) {
    throw new Error("Имя пакета уже занято: " + name);
  }
}
const design = pkg("design-catalog");
const lint = pkg("eslint-config");
const url = "prototypes/home/index.html";
const escaped = title
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;");
const files = {
  "package.json": json({
    name,
    private: true,
    type: "module",
    version: "0.1.0",
    scripts: {
      dev: "nuxt dev",
      build: "nuxt build",
      postinstall: "nuxt prepare",
      lint: "eslint .",
      typecheck: "nuxt typecheck",
    },
    dependencies: {
      [ui]: "workspace:*",
      [design]: "workspace:*",
      nuxt: "catalog:",
      vue: "catalog:",
      "vue-router": "catalog:",
      "sass-embedded": "catalog:",
    },
    devDependencies: {
      [lint]: "workspace:*",
      eslint: "catalog:",
      typescript: "catalog:",
      "vue-tsc": "catalog:",
      "@types/node": "catalog:",
    },
  }),
  ".env.example":
    "# Настройки локального проекта OpenDesign\nNUXT_PUBLIC_OPENDESIGN_PROJECT_URL=\n",
  "tsconfig.json": json({ extends: "./.nuxt/tsconfig.json" }),
  "eslint.config.mts":
    'import boundaries from "' +
    lint +
    '/boundaries";\nimport config from "' +
    lint +
    '/nuxt";\n\nexport default [...config, boundaries(import.meta.url)];\n',
  "nuxt.config.ts":
    'import { fileURLToPath } from "node:url";\n\nexport default defineNuxtConfig({\n  ssr: false,\n  compatibilityDate: "2025-07-15",\n  devtools: { enabled: true },\n  modules: ["' +
    design +
    '/nuxt"],\n  css: ["' +
    ui +
    '/styles"],\n  alias: { "#screens": fileURLToPath(new URL("./screens", import.meta.url)) },\n});\n',
  "design.config.ts":
    'import type { BreakpointName } from "' +
    ui +
    '";\nimport type { DesignConfig } from "' +
    design +
    '/model";\n\nexport default ' +
    json({ id, title }).trim() +
    " satisfies DesignConfig<BreakpointName>;\n",
  "app/pages/index.vue":
    '<script setup lang="ts">\nimport HomeScreen from "#screens/home/HomeScreen.vue";\n\nconst title = ' +
    JSON.stringify(title).replaceAll("<", "\\u003c") +
    ';\n</script>\n\n<template>\n  <HomeScreen :title="title" />\n</template>\n',
  "opendesign/index.html": read("index.html"),
  "opendesign/publish.json": json({
    catalog: JSON.parse(read("publish.json")).catalog,
    frames: JSON.parse(read("publish.json")).frames,
    artifacts: { home: { entry: "index.html", files: [] } },
  }),
  ["opendesign/" + url]:
    '<!doctype html>\n<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
    escaped +
    '</title><link rel="stylesheet" href="../../design-system/tokens.css"></head><body><h1>' +
    escaped +
    "</h1></body></html>\n",
  ...screenFiles(
    directory,
    "home",
    title,
    false,
    { default: url },
    { default: "Главная" },
    undefined,
    true,
  ),
};
await createFiles(directory, files);
const pnpm = process.env.npm_execpath;
if (!pnpm) {
  throw new Error("Для установки выполните pnpm install");
}
try {
  execFileSync(process.execPath, [pnpm, "install", "--no-frozen-lockfile"], {
    cwd: root,
    stdio: "inherit",
  });
  await prepareDesign(root, id);
} catch (error) {
  console.error(
    "Файлы сохранены в " +
      directory +
      ". Для продолжения: pnpm install --no-frozen-lockfile && pnpm design:prepare --app " +
      id,
  );
  throw error;
}
console.log("Приложение создано. Запуск: pnpm dev --app " + id);
