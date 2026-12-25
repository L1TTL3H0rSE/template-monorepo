import { readFileSync } from "node:fs";
import { basename, extname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import vue from "@vitejs/plugin-vue";
import { defaultClientConditions, type UserConfig } from "vite";

import { acceptedStates, readAccepted } from "./accepted.mts";
import { designAuditHandler } from "./accessibility-dev.mts";
import type { appContracts } from "./app-contracts.mts";
import { appContractResource } from "./appContractRequest.ts";
import { displayHtml } from "./appearance-html.mts";
import { auditResource } from "./auditRequest.ts";
import { acceptedResource } from "./catalog/acceptedStates.ts";
import { catalogStates } from "./catalog/states.ts";
import { workspace } from "./cli/workspace.mts";
import type { devFrames } from "./dev-frames.mts";
import { liveInspectionHandler } from "./live-dev.mts";
import { liveResource } from "./liveProtocol.ts";
import { frameId, type CatalogSection } from "./model.ts";
import {
  playgroundDraftHandler,
  playgroundDraftResource,
} from "./playgroundDraft.mts";
import { sourceFile } from "./resources.mts";
import { isDecision, worktreeId } from "./snapshot.mts";
import type { Viewports } from "./viewports.ts";

type Asset = { fileName: string; source: string };
interface CatalogBuild {
  project: string;
  metadata: string;
  projectId: string;
  frames: ReturnType<typeof devFrames>;
  appContracts?: ReturnType<typeof appContracts>;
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
  const revisionModule = "virtual:design-prototype-revisions";
  const revisions: Record<string, number> = {};
  const prototype = (file: string) =>
    file.endsWith(".html") &&
    isWithin(join(config.project, "prototypes"), file);
  let revokeLive: (() => void) | undefined;
  return {
    ...config.vite,
    define: {
      __DESIGN_ARTIFACT_ORIGIN__: "null",
      ...config.vite.define,
    },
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
        resolveId(id) {
          if (id === revisionModule) {
            return "\0" + id;
          }
        },
        load(id) {
          if (id === "\0" + revisionModule) {
            return "export default " + JSON.stringify(revisions);
          }
        },
        hotUpdate({ type, file }) {
          if (
            this.environment.name !== "client" ||
            type !== "update" ||
            !prototype(file)
          ) {
            return;
          }
          // Иначе для HTML вне графа модулей Vite в middleware Nuxt
          // перезагружает всю витрину вместе с соседними фреймами.
          const key = relative(config.project, file).split(sep).join("/");
          revisions[key] = (revisions[key] ?? 0) + 1;
          const module = this.environment.moduleGraph.getModuleById(
            "\0" + revisionModule,
          );
          if (module) {
            return [module];
          }
        },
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
              __DESIGN_PROJECT__: JSON.stringify(config.projectId),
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
        closeBundle() {
          revokeLive?.();
          config.frames.invalidate();
        },
        configureServer(server) {
          config.frames.watch((files) => {
            const external = files.filter(
              (file) =>
                !config.discoveryRoots.some((root) => isWithin(root, file)),
            );
            if (external.length) {
              server.watcher.add(external);
            }
          });
          const violations = new Map<string, string>();
          const live = liveInspectionHandler(
            config.projectId,
            server.config.base,
            async ({ frame, side }) => {
              const metadata = await server.ssrLoadModule(config.metadata);
              if (side === "nuxt") {
                return (
                  metadata.appRoutes?.includes(frame) &&
                  !!metadata.appFixtures?.[frame]
                );
              }
              return catalogStates(metadata.catalog.sections).some(
                (state) =>
                  (frameId(state.file) ?? state.file) === frame &&
                  (side === "vue"
                    ? !!frameId(state.file)
                    : !frameId(state.file) || !!state.artifact),
              );
            },
          );
          server.middlewares.use(
            server.config.base + liveResource,
            live.handle,
          );
          revokeLive = live.revokeAll;
          server.httpServer?.once("close", live.revokeAll);
          if (config.appContracts) {
            server.middlewares.use(
              server.config.base + appContractResource,
              config.appContracts.handle,
            );
          }
          server.middlewares.use(
            server.config.base + playgroundDraftResource,
            playgroundDraftHandler(
              config.workspace,
              config.projectId,
              config.editorProject?.(false),
              config.appContracts?.read,
              server.config.base,
            ),
          );
          server.middlewares.use(
            server.config.base + "__design_project.json",
            (_req, res) => {
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.end(
                JSON.stringify({
                  id: config.projectId,
                  development: true,
                  worktree: worktreeId(config.workspace, config.projectId),
                  a11yErrors: [...new Set(violations.values())],
                }),
              );
            },
          );
          server.middlewares.use(
            server.config.base + acceptedResource,
            (_req, res) => {
              const { directory } = workspace(
                config.workspace,
                config.projectId,
              );
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              try {
                res.end(
                  JSON.stringify(acceptedStates(readAccepted(directory), true)),
                );
              } catch (error) {
                server.config.logger.error(String(error));
                res.statusCode = 500;
                res.end("[]");
              }
            },
          );
          server.middlewares.use(
            server.config.base + auditResource,
            designAuditHandler(
              server.config.base,
              async () => {
                const metadata = await server.ssrLoadModule(config.metadata);
                const { sections, viewports } = metadata.catalog as {
                  sections: CatalogSection[];
                  viewports: Viewports;
                };
                const routes: string[] = metadata.appRoutes ?? [];
                return {
                  sections,
                  viewports,
                  appRoutes: routes.filter((id) => metadata.appFixtures?.[id]),
                };
              },
              (selection, result) => {
                const {
                  id,
                  side,
                  device,
                  variant,
                  scenario,
                  fixture,
                  through,
                } = selection;
                const key = JSON.stringify([
                  id,
                  side,
                  device,
                  variant,
                  scenario,
                  fixture,
                  through,
                ]);
                violations.delete(key);
                if (result.violations.length) {
                  violations.set(key, id);
                }
                if (violations.size > 500) {
                  violations.delete(violations.keys().next().value!);
                }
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
            ...(config.appContracts?.inputs ?? []),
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
            if (isDecision(file)) {
              server.ws.send({ type: "custom", event: "design:decided" });
              return;
            }
            pending = undefined;
            if (/\.(?:vue|[cm]?[jt]s|s?css|html|json)$/iu.test(file)) {
              live.revokeAll();
            }
            if (event === "change" && prototype(file)) {
              return;
            }
            config.appContracts
              ?.update(file, event)
              .catch((error: unknown) =>
                server.config.logger.error(String(error)),
              );
            if (
              config.frames.imported(file) ||
              prototype(file) ||
              ((event !== "change" ||
                !file.endsWith(".vue") ||
                file.includes(".examples")) &&
                config.discoveryRoots.some((root) => isWithin(root, file)))
            ) {
              config.frames.invalidate();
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
                } else if (path === "design-system/catalog.json") {
                  source = readFileSync(
                    join(config.workspace, ".cache/design-system.catalog.json"),
                  );
                } else {
                  source = readFileSync(sourceFile(config.project, path));
                }
                if (path.endsWith(".html")) {
                  res.setHeader("Cache-Control", "no-store");
                }
                res.setHeader(
                  "Content-Type",
                  types[extname(basename(path)).slice(1)] ??
                    "application/octet-stream",
                );
                res.end(
                  path.endsWith(".html") &&
                    req.headers["sec-fetch-dest"] === "iframe"
                    ? displayHtml(source)
                    : source,
                );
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
