import { readFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

import vue from "@vitejs/plugin-vue";
import {
  createServer,
  normalizePath,
  type UserConfig,
  type ViteDevServer,
} from "vite";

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
  assets: (server: ViteDevServer) => Promise<Asset[]>;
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
  let renderer: ViteDevServer | undefined;
  const plugins = () => [vue()];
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
      ...plugins(),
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
          renderer = await createServer({
            ...config.vite,
            configFile: false,
            root: dirname(config.registry),
            ssr: {
              external: ["vue", "vue/server-renderer", "@vue/server-renderer"],
            },
            plugins: plugins(),
            appType: "custom",
            server: {
              middlewareMode: true,
              hmr: false,
              watch: null,
              ws: false,
            },
          });
          try {
            for (const asset of await config.assets(renderer)) {
              this.emitFile({ type: "asset", ...asset });
            }
          } finally {
            await renderer.close();
            renderer = undefined;
          }
        },
        configureServer(server) {
          server.watcher.add(config.discoveryRoots);
          let pending: Promise<Asset[]> | undefined;
          server.watcher.on("all", () => {
            pending = undefined;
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
                pending ??= config.assets(server).catch((error) => {
                  pending = undefined;
                  throw error;
                });
                const asset = (await pending).find(
                  (a) => a.fileName === path.slice("opendesign-build/".length),
                );
                if (!asset) {
                  return next();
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
