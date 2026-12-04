import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { artifactPreviewFile } from "@starter/design-catalog/model";
import { catalogVite } from "@starter/design-catalog/vite";
import { loadEnv } from "vite";

import { catalog, catalogData, descriptors } from "./catalog.ts";
import { renderPage } from "./shell.ts";
const workspace = resolve(import.meta.dirname, "../../..");
const project = resolve(workspace, "opendesign");
const app = resolve(import.meta.dirname, "../app");
const source = resolve(workspace, "packages/components/src");
const shared = resolve(workspace, "packages/shared/src");
const designCatalog = resolve(workspace, "packages/design-catalog/src");
export default catalogVite({
  workspace,
  project,
  discoveryRoots: [app, source],
  editorProject: () =>
    loadEnv(
      "development",
      resolve(app, ".."),
      "NUXT_PUBLIC_OPENDESIGN_PROJECT_URL",
    ).NUXT_PUBLIC_OPENDESIGN_PROJECT_URL,
  registry: resolve(import.meta.dirname, "registry.ts"),
  metadata: resolve(import.meta.dirname, "metadata.ts"),
  vite: {
    resolve: {
      alias: [
        { find: "~", replacement: app },
        {
          find: /^@starter\/components$/u,
          replacement: resolve(source, "index.ts"),
        },
        {
          find: /^@starter\/components\/scss\//u,
          replacement: source.replaceAll("\\", "/") + "/assets/scss/",
        },
        {
          find: "@starter/components/styles",
          replacement: resolve(source, "assets/scss/global.scss"),
        },
        {
          find: /^@starter\/shared\/(data|forms|search)$/u,
          replacement: shared.replaceAll("\\", "/") + "/$1/index.ts",
        },
        {
          find: "@starter/design-catalog/feedback",
          replacement: resolve(designCatalog, "feedback.ts"),
        },
        {
          find: "@starter/design-catalog/screenshot",
          replacement: resolve(designCatalog, "designScreenshot.ts"),
        },
        {
          find: "@starter/design-catalog/urls",
          replacement: resolve(designCatalog, "urls.ts"),
        },
      ],
    },
    ssr: { external: ["vue", "vue/server-renderer", "@vue/server-renderer"] },
    define: {
      __COMPONENTS_BUILD_FINGERPRINT__: JSON.stringify("design-source"),
    },
    css: {
      preprocessorOptions: {
        scss: {
          additionalData: '@use "@starter/components/scss/api.scss" as *;',
        },
      },
    },
  },
  async assets(server) {
    const files = [
      {
        fileName: "catalog-data.js",
        source: catalogData(
          JSON.parse(readFileSync(resolve(project, "publish.json"), "utf8")),
          true,
        ),
      },
      {
        fileName: "shell.css",
        source: (
          await server.ssrLoadModule(
            "/@fs/" +
              resolve(app, "components/app-shell.scss").replaceAll("\\", "/") +
              "?inline",
          )
        ).default as string,
      },
    ];
    for (const item of catalog.sections.flatMap((section) => section.items)) {
      if (!item.activeRoute) {
        continue;
      }
      for (const [key, file] of Object.entries(item.artifacts ?? {})) {
        const preview = artifactPreviewFile(item, key)!;
        files.push({
          fileName: preview.slice("opendesign-build/".length),
          source: await renderPage(
            server,
            project,
            file,
            preview,
            item.activeRoute,
            descriptors,
          ),
        });
      }
    }
    return files;
  },
});
