import { copyFileSync, readFileSync } from "node:fs";
import { posix, resolve } from "node:path";

import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

import { artifactPreviewFile, catalog, catalogData } from "./catalog.ts";
import { groups } from "./frames.ts";

const appDir = resolve(import.meta.dirname, "../app");
const projectDir = resolve(import.meta.dirname, "../../../opendesign");

function fullPageArtifact(file: string, preview: string, activeList: boolean) {
  const source = readFileSync(resolve(projectDir, file), "utf8");
  const marker = "<!-- page-content -->";
  const body = /(<body\b[^>]*>)[\s\S]*?<!-- page-content -->/i;
  if (!body.test(source)) {
    throw new Error(`Для экрана ${file} укажите начало содержимого: ${marker}`);
  }
  const originalDir = posix.dirname(file);
  const relative = (path: string) => posix.relative(originalDir, path);
  const shell = readFileSync(
    resolve(projectDir, "prototypes/app-shell/v1/layout.html"),
    "utf8",
  )
    .replaceAll(
      "{{home}}",
      relative("opendesign-build/v1/screens/home/default.html"),
    )
    .replaceAll(
      "{{characters}}",
      relative("opendesign-build/v1/screens/characters/list.html"),
    )
    .replace("{{activeCharacters}}", activeList ? 'aria-current="page"' : "");
  const [header, footer] = shell.split(marker);
  if (!header || !footer) {
    throw new Error(`В оболочке страницы нужен ${marker}`);
  }
  // Браузер загружает JS, CSS и картинки утверждённого HTML из его исходной папки.
  const base = posix.relative(posix.dirname(preview), originalDir) + "/";
  const css = relative("prototypes/app-shell/v1/layout.css");
  return source
    .replace(/<head\b[^>]*>/i, (head) => `${head}<base href="${base}">`)
    .replace(/<\/head>/i, `<link rel="stylesheet" href="${css}"></head>`)
    .replace(body, (_match, open: string) => open + header)
    .replace(/<\/body>/i, () => footer + "</body>");
}

function html(title: string, css: string, content: string) {
  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><link rel="stylesheet" href="${css}"></head>
<body>${content}</body></html>\n`;
}

export default defineConfig({
  publicDir: false,
  resolve: { alias: { "~": appDir } },
  css: {
    preprocessorOptions: {
      scss: {
        additionalData: '@use "@starter/components/scss/api.scss" as *;',
      },
    },
  },
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    outDir: resolve(projectDir, "opendesign-build"),
    emptyOutDir: true,
    lib: {
      entry: resolve(import.meta.dirname, "main.ts"),
      name: "DesignFrame",
      formats: ["iife"],
      fileName: () => "frame.js",
      cssFileName: "frame",
    },
  },
  plugins: [
    vue(),
    {
      name: "opendesign-frames",
      writeBundle() {
        copyFileSync(
          new URL(import.meta.resolve("@starter/components/styles")),
          resolve(projectDir, "design-system/tokens.css"),
        );
      },
      generateBundle() {
        for (const section of catalog.sections) {
          for (const item of section.items) {
            if (item.artifactLayout !== "app") {
              continue;
            }
            for (const [key, file] of Object.entries(item.artifacts ?? {})) {
              const preview = artifactPreviewFile(item, key)!;
              this.emitFile({
                type: "asset",
                fileName: preview.slice("opendesign-build/".length),
                source: fullPageArtifact(
                  file,
                  preview,
                  item.id === "characters",
                ),
              });
            }
          }
        }
        for (const [group, states] of Object.entries(groups)) {
          for (const [state, label] of Object.entries(states)) {
            const path = `v1/${group}/${state}.html`;
            const page = html(
              label,
              "../../../frame.css",
              `<div id="frame" data-group="${group}" data-state="${state}"></div>
<script src="../../../frame.js" defer></script>`,
            );
            this.emitFile({ type: "asset", fileName: path, source: page });
          }
        }
        this.emitFile({
          type: "asset",
          fileName: "catalog-data.js",
          source: catalogData(
            JSON.parse(
              readFileSync(resolve(projectDir, "publish.json"), "utf8"),
            ),
            true,
          ),
        });
        // Старые ссылки на индекс сборки открывают ту же витрину на уровень глубже.
        const index = readFileSync(resolve(projectDir, "index.html"), "utf8");
        const catalogIndex = index
          .replaceAll('"prototypes/', '"../prototypes/')
          .replaceAll('"opendesign-build/', '"')
          .replace('data-project-root=""', 'data-project-root="../"');
        this.emitFile({
          type: "asset",
          fileName: "index.html",
          source: catalogIndex,
        });
        this.emitFile({
          type: "asset",
          fileName: "search.html",
          source: catalogIndex
            .replace("<body ", '<body data-search="Ошибка имени" ')
            .replace(
              "<title>Витрина интерфейсов</title>",
              "<title>Витрина · Поиск по состояниям</title>",
            ),
        });
      },
    },
  ],
});
