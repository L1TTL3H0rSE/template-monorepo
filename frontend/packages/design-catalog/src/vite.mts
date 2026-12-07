import { readFileSync } from "node:fs";
import { basename, extname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import vue from "@vitejs/plugin-vue";
import { defaultClientConditions, type UserConfig } from "vite";

import { designAuditHandler } from "./accessibility-dev.mts";
import { auditResource } from "./auditRequest.ts";
import type { CatalogSection } from "./model.ts";
import { sourceFile } from "./resources.mts";

type Asset = { fileName: string; source: string };
interface CatalogBuild {
  project: string;
  metadata: string;
  projectId: string;
  workspace: string;
  discoveryRoots: string[];
  editorProject?: (shared: boolean) => string | undefined;
  vite: UserConfig;
  assets: () => Asset[] | Promise<Asset[]>;
  prepare?: { inputs: string[]; run: () => Promise<void> };
}
const types: Record<string, string> = {
  html: "text/html; charset=utf-8",
  css: "text/css",
  js: "application/javascript",
  json: "application/json",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  woff2: "font/woff2",
};

function isWithin(root: string, file: string) {
  const path = relative(root, file);
  return path !== ".." && !path.startsWith(".." + sep) && !isAbsolute(path);
}

export function catalogVite(config: CatalogBuild): UserConfig {
  const root = fileURLToPath(new URL("../runtime", import.meta.url));
  return {
    ...config.vite,
    root,
    base: "./",
    publicDir: false,
    resolve: {
      ...config.vite.resolve,
      conditions: [
        "opendesign",
        ...(config.vite.resolve?.conditions ?? defaultClientConditions),
      ],
      dedupe: ["vue"],
    },
    server: { ...config.vite.server, fs: { allow: [config.workspace] } },
    build: {
      outDir: join(config.project, "opendesign-build"),
      emptyOutDir: true,
      rolldownOptions: {
        input: {
          catalog: join(root, "index.html"),
          frame: join(root, "frame.html"),
        },
      },
    },
    plugins: [
      vue(),
      ...(config.vite.plugins ?? []),
      {
        name: "design-catalog-assets",
        async config(_config, { command }) {
          if (command === "serve") {
            await config.prepare?.run();
          }
          return {
            define: {
              __DESIGN_DEV__: JSON.stringify(command === "serve"),
              __DESIGN_EDITOR_URL__: JSON.stringify(
                command === "serve"
                  ? (config.editorProject?.(false) ?? null)
                  : null,
              ),
              __DESIGN_SHARED_EDITOR_URL__: JSON.stringify(
                command === "serve"
                  ? (config.editorProject?.(true) ?? null)
                  : null,
              ),
              __DESIGN_COMMON__: JSON.stringify(
                config.projectId === "components",
              ),
            },
          };
        },
        async generateBundle() {
          this.emitFile({
            type: "asset",
            fileName: "__design_project.json",
            source: JSON.stringify({ id: config.projectId }),
          });
          for (const asset of await config.assets()) {
            this.emitFile({ type: "asset", ...asset });
          }
        },
        configureServer(server) {
          server.middlewares.use(
            server.config.base + "__design_project.json",
            (_req, res) => {
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.end(JSON.stringify({ id: config.projectId }));
            },
          );
          server.middlewares.use(
            server.config.base + auditResource,
            designAuditHandler(
              server.config.base,
              async () =>
                (await server.ssrLoadModule(config.metadata)).catalog as {
                  sections: CatalogSection[];
                },
            ),
          );
          const prepare = config.prepare;
          const assetRoots = [
            "design-system",
            "prototypes",
            "publish.json",
          ].map((file) => join(config.project, file));
          server.watcher.add([
            ...config.discoveryRoots,
            ...assetRoots,
            ...(prepare?.inputs ?? []),
          ]);
          let pending: Promise<Asset[]> | undefined;
          let preparing = false;
          let changed = false;
          function refreshAssets() {
            server.ws.send({ type: "custom", event: "design:system-updated" });
          }
          async function regenerate() {
            preparing = true;
            let generated = false;
            try {
              while (changed) {
                changed = false;
                try {
                  await prepare!.run();
                  generated = true;
                } catch (error) {
                  generated = false;
                  server.config.logger.error(String(error));
                }
              }
              if (generated) {
                refreshAssets();
              }
            } finally {
              preparing = false;
            }
          }
          server.watcher.on("all", (event, file) => {
            if (
              file.endsWith(".tmp") ||
              !["add", "change", "unlink"].includes(event)
            ) {
              return;
            }
            pending = undefined;
            if (
              event !== "change" &&
              config.discoveryRoots.some((root) => isWithin(root, file))
            ) {
              for (const id of ["virtual:design-project", config.metadata]) {
                const module = server.moduleGraph.getModuleById("\0" + id);
                if (module) {
                  server.moduleGraph.invalidateModule(module);
                }
              }
              server.ws.send({ type: "full-reload" });
            }
            if (prepare?.inputs.some((input) => isWithin(input, file))) {
              changed = true;
              if (!preparing) {
                regenerate().catch((error: unknown) =>
                  server.config.logger.error(String(error)),
                );
              }
            } else if (assetRoots.some((root) => isWithin(root, file))) {
              refreshAssets();
            }
          });
          server.middlewares.use(
            server.config.base + "__design__/",
            async (req, res, next) => {
              try {
                const path = decodeURIComponent(
                  new URL(req.url ?? "/", "http://localhost").pathname,
                ).slice(1);
                let source: Buffer | string;
                if (path === "opendesign-build/frame.html") {
                  res.writeHead(302, {
                    Location:
                      server.config.base +
                      "frame.html" +
                      new URL(req.url ?? "/", "http://localhost").search,
                  });
                  res.end();
                  return;
                }
                if (path.startsWith("opendesign-build/")) {
                  const requested = (pending ??= Promise.resolve().then(() =>
                    config.assets(),
                  ));
                  const assets = await requested.catch((error: unknown) => {
                    if (pending === requested) {
                      pending = undefined;
                    }
                    throw error;
                  });
                  const asset = assets.find(
                    (a) =>
                      a.fileName === path.slice("opendesign-build/".length),
                  );
                  if (!asset) {
                    res.writeHead(404);
                    res.end();
                    return;
                  }
                  source = asset.source;
                } else {
                  source = readFileSync(sourceFile(config.project, path));
                }
                res.setHeader(
                  "Content-Type",
                  types[extname(basename(path)).slice(1)] ??
                    "application/octet-stream",
                );
                res.end(source);
              } catch (error) {
                if ((error as NodeJS.ErrnoException).code === "ENOENT") {
                  res.statusCode = 404;
                  res.end();
                } else {
                  next(error);
                }
              }
            },
          );
        },
      },
    ],
  };
}
