import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

import {
  catalogData,
  type CatalogSection,
  type FrameGroup,
} from "@starter/design-catalog/model";
import { catalogVite } from "@starter/design-catalog/vite";
import { compileString } from "sass-embedded";
import { loadEnv } from "vite";

import { renderPage } from "./shell.ts";
const workspace = resolve(import.meta.dirname, "../../..");
const project = resolve(workspace, "opendesign");
const app = resolve(import.meta.dirname, "../app");
const components = resolve(workspace, "packages/components");
const source = resolve(components, "src");
const shared = resolve(workspace, "packages/shared/src");
const designCatalog = resolve(workspace, "packages/design-catalog/src");
const execute = promisify(execFile);
const legacyPages = [
  "prototypes/characters/v1/empty-invalid.html",
  ...[
    "view",
    "edit",
    "invalid",
    "invalid-long",
    "saving",
    "name-taken",
    "page-loading",
    "page-error",
  ].map((state) => "prototypes/profile/v1/" + state + ".html"),
];
export default catalogVite({
  workspace,
  project,
  prepare: {
    inputs: [
      source,
      resolve(components, "scripts"),
      resolve(components, "tsconfig.json"),
      resolve(project, "design-system/frames"),
      resolve(project, "design-system/samples.js"),
    ],
    async run() {
      await execute(process.execPath, ["scripts/prepare-design-system.mts"], {
        cwd: components,
      });
    },
  },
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
  async assets() {
    // Отдельный процесс видит текущие дескрипторы вместе с их зависимостями.
    const [shellStyles, manifest, { stdout }] = await Promise.all([
      readFile(resolve(app, "components/app-shell.scss"), "utf8"),
      readFile(resolve(project, "publish.json"), "utf8"),
      execute(process.execPath, [
        "--input-type=module",
        "--eval",
        "const { catalog, descriptors } = await import(process.argv[1]); process.stdout.write(JSON.stringify({ catalog, descriptors }));",
        pathToFileURL(resolve(import.meta.dirname, "catalog.ts")).href,
      ]),
    ]);
    const { catalog, descriptors } = JSON.parse(stdout) as {
      catalog: { sections: CatalogSection[] };
      descriptors: FrameGroup[];
    };
    const files = [
      {
        fileName: "catalog-data.js",
        source: catalogData(catalog, JSON.parse(manifest), true),
      },
      {
        fileName: "shell.css",
        source: compileString('@use "breakpoints" as *;\n' + shellStyles, {
          loadPaths: [resolve(source, "assets/scss")],
        }).css,
      },
    ];
    const previews = new Map(legacyPages.map((file) => [file, "/characters"]));
    for (const item of catalog.sections.flatMap((section) => section.items)) {
      if (!item.activeRoute) {
        continue;
      }
      for (const file of Object.values(item.artifacts ?? {})) {
        previews.set(file, item.activeRoute);
      }
    }
    for (const [file, route] of previews) {
      const fileName = "pages/" + file;
      files.push({
        fileName,
        source: renderPage(
          project,
          file,
          "opendesign-build/" + fileName,
          route,
          descriptors,
        ),
      });
    }
    return files;
  },
});
