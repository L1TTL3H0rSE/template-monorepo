import { resolve } from "node:path";

import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

import { groups } from "./frames.ts";

const appDir = resolve(import.meta.dirname, "../app");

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
    outDir: resolve(
      import.meta.dirname,
      "../../../opendesign/opendesign-build",
    ),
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
      generateBundle() {
        const sections = [];
        for (const [group, states] of Object.entries(groups)) {
          const links = [];
          for (const [state, label] of Object.entries(states)) {
            const path = `v1/${group}/${state}.html`;
            const page = html(
              label,
              "../../../frame.css",
              `<div id="frame" data-group="${group}" data-state="${state}"></div>
<script src="../../../frame.js" defer></script>`,
            );
            this.emitFile({ type: "asset", fileName: path, source: page });
            links.push(`<li><a href="${path}">${label}</a></li>`);
          }
          sections.push(
            `<section><h2>${group.split("/")[1]}</h2><ul>${links.join("\n")}</ul></section>`,
          );
        }
        this.emitFile({
          type: "asset",
          fileName: "index.html",
          source: html(
            "Компоненты и экраны",
            "../catalog.css",
            `<main><h1>Компоненты и экраны</h1>${sections.join("\n")}</main>`,
          ),
        });
      },
    },
  ],
});
