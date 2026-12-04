import { readFileSync } from "node:fs";
import { basename, extname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import vue from "@vitejs/plugin-vue";
import { normalizePath, type UserConfig } from "vite";

import { sourceFile } from "./resources.mts";

type Asset = { fileName: string; source: string };
interface CatalogBuild {
  project: string;
  registry: string;
  metadata: string;
  workspace: string;
  discoveryRoots: string[];
  editorProject?: () => string | undefined;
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
export function catalogVite(config: CatalogBuild): UserConfig {
  const root = fileURLToPath(new URL("../runtime", import.meta.url));
  return {
    ...config.vite,
    root,
    base: "./",
    publicDir: false,
    resolve: {
      ...config.vite.resolve,
      alias: [
        {
          find: "virtual:design-project",
          replacement: normalizePath(config.registry),
        },
        {
          find: "virtual:design-metadata",
          replacement: normalizePath(config.metadata),
        },
        ...(Array.isArray(config.vite.resolve?.alias)
          ? config.vite.resolve.alias
          : []),
      ],
      dedupe: ["vue"],
    },
    server: { fs: { allow: [config.workspace] } },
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
      {
        name: "design-catalog-assets",
        config(_config, { command }) {
          return {
            define: {
              __DESIGN_DEV__: JSON.stringify(command === "serve"),
              __DESIGN_EDITOR_URL__: JSON.stringify(
                command === "serve" ? (config.editorProject?.() ?? null) : null,
              ),
            },
          };
        },
        async generateBundle() {
          for (const asset of await config.assets()) {
            this.emitFile({ type: "asset", ...asset });
          }
        },
        async configureServer(server) {
          const prepare = config.prepare;
          if (prepare) {
            await prepare.run();
          }
          server.watcher.add([
            ...config.discoveryRoots,
            ...["design-system", "prototypes", "publish.json"].map((file) =>
              join(config.project, file),
            ),
            ...(prepare?.inputs ?? []),
          ]);
          let pending: Promise<Asset[]> | undefined;
          let preparing = false;
          let changed = false;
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
                server.ws.send({
                  type: "custom",
                  event: "design:system-updated",
                });
              }
            } finally {
              preparing = false;
            }
          }
          server.watcher.on("all", (event, file) => {
            pending = undefined;
            if (
              ["add", "change", "unlink"].includes(event) &&
              prepare?.inputs.some((input) => {
                const path = relative(input, file);
                return (
                  path !== ".." &&
                  !path.startsWith(".." + sep) &&
                  !isAbsolute(path)
                );
              })
            ) {
              changed = true;
              if (!preparing) {
                regenerate().catch((error: unknown) =>
                  server.config.logger.error(String(error)),
                );
              }
            }
          });
          server.middlewares.use("/__design__/", async (req, res, next) => {
            try {
              const path = decodeURIComponent(
                new URL(req.url ?? "/", "http://localhost").pathname,
              ).slice(1);
              let source: Buffer | string;
              if (path === "opendesign-build/frame.html") {
                res.writeHead(302, {
                  Location:
                    "/frame.html" +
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
                  (a) => a.fileName === path.slice("opendesign-build/".length),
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
          });
        },
      },
    ],
  };
}
