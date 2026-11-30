import { resolve } from "node:path";

import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

export default defineConfig({
  publicDir: false,
  plugins: [vue()],
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    outDir: resolve(
      import.meta.dirname,
      "../../../../opendesign/opendesign-build/catalog",
    ),
    emptyOutDir: true,
    lib: {
      entry: resolve(import.meta.dirname, "main.ts"),
      name: "OpenDesignCatalog",
      formats: ["iife"],
      fileName: () => "catalog.js",
      cssFileName: "catalog",
    },
  },
});
