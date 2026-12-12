import { readFileSync } from "node:fs";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { basename, posix, resolve } from "node:path";

import type { Nuxt } from "nuxt/schema";
import type { ViteDevServer } from "vite";

import { readAppFixtures } from "./app-fixtures.mts";
import type {
  ArtifactPreviewCatalog,
  serveArtifactPreviews,
} from "./artifact-preview-server.mts";

interface OpenDesignTab {
  name: string;
  title: string;
  icon: string;
  view: { type: "iframe"; src: string };
}

type DevOptions = Nuxt["options"] & {
  devServerHandlers: {
    handler(event: {
      node: { req: IncomingMessage; res: ServerResponse };
    }): Promise<void>;
  }[];
};

declare module "nuxt/schema" {
  interface NuxtHooks {
    "devtools:customTabs": (tabs: OpenDesignTab[]) => void;
  }
}

export default async function openDesignModule(_options: unknown, nuxt: Nuxt) {
  // Nuxt генерирует пути для typecheck с dev=false. Маршруты подключаем только в dev.
  nuxt.options.alias["#opendesign-fixture"] = resolve(
    import.meta.dirname,
    "NuxtFixtureHost.vue",
  );
  nuxt.options.alias["#opendesign-fixture-protocol"] = resolve(
    import.meta.dirname,
    "appFixtureProtocol.ts",
  );
  if (!nuxt.options.dev) {
    return;
  }

  const [{ workspace }, { devDiscovery }] = await Promise.all([
    import("./cli/workspace.mts"),
    import("./dev-discovery.mts"),
  ]);
  const root = resolve(nuxt.options.rootDir, "../..");
  const selected = workspace(root, basename(nuxt.options.rootDir));

  const { baseURL, buildAssetsDir } = nuxt.options.app;
  const fixtures = readAppFixtures(selected.directory);
  const fixturePaths = new Set(
    fixtures.map(({ route }) => posix.join("/", baseURL, route).toLowerCase()),
  );
  if (fixtures.length) {
    nuxt.hook("pages:extend", (pages) => {
      const reserved = pages.find(({ path }) =>
        path.toLowerCase().startsWith("/__opendesign-fixtures/"),
      );
      if (reserved) {
        throw new Error(
          "Маршрут зарезервирован для Nuxt-фикстур: " + reserved.path,
        );
      }
      pages.push(
        ...fixtures.map(({ id, route, component, native }) => ({
          name: "opendesign-fixture-" + id,
          path: route,
          file: component,
          meta: { layout: false, ...(native ? { designFixture: id } : {}) },
        })),
      );
    });
  }
  const base = posix.join("/", baseURL, "__opendesign/");
  const designFiles = base + "__design__/";
  const readCatalog = async (server: ViteDevServer) =>
    (await server.ssrLoadModule("virtual:design-metadata"))
      .catalog as ArtifactPreviewCatalog;
  // Nuxt CLI передаёт остальные WebSocket-пути воркеру Nitro.
  const hmrPath = posix.relative(
    base,
    posix.join("/", baseURL, buildAssetsDir, "opendesign-hmr"),
  );
  nuxt.options.runtimeConfig.public.designDevShowcasePath = base;
  nuxt.hook("devtools:customTabs", (tabs) => {
    tabs.push({
      name: "opendesign",
      title: "OpenDesign",
      icon: "carbon:design-reference",
      view: { type: "iframe", src: base },
    });
  });

  let listener: Server | undefined;
  let showcase: Promise<ViteDevServer> | undefined;
  let artifacts: Awaited<ReturnType<typeof serveArtifactPreviews>> | undefined;
  let closing = false;
  const discovery = devDiscovery(selected);
  nuxt.hook("listen", async (server, { https }: { https?: unknown }) => {
    listener = server;
    await discovery.listen(server, base, Boolean(https));
  });
  nuxt.hook("close", async () => {
    closing = true;
    try {
      const vite = await showcase?.catch(() => undefined);
      await Promise.all([vite?.close(), artifacts?.close()]);
    } finally {
      await discovery.close();
    }
  });

  const options = nuxt.options as DevOptions;
  options.devServerHandlers.push({
    async handler(event) {
      const { req, res } = event.node;
      const { pathname, search } = new URL(req.url ?? "/", "http://localhost");
      if (fixturePaths.has(pathname.toLowerCase().replace(/\/$/u, ""))) {
        res.setHeader("Cache-Control", "no-store");
        res.setHeader(
          "Content-Security-Policy",
          "connect-src 'none'; frame-src 'none'; form-action 'none'; frame-ancestors 'self'",
        );
        if (req.method === "HEAD") {
          res.writeHead(204).end();
        }
        return;
      }
      if (pathname === base.slice(0, -1)) {
        res.writeHead(308, { Location: base + search });
        res.end();
        return;
      }
      if (!pathname.startsWith(base)) {
        return;
      }
      if (!listener || closing) {
        res.writeHead(503).end();
        return;
      }
      if (!showcase && pathname === base + "__design_audit__") {
        res
          .writeHead(503, { "Content-Type": "application/json; charset=utf-8" })
          .end(
            JSON.stringify({
              error: "Сначала откройте dev-витрину в браузере.",
            }),
          );
        return;
      }

      const httpServer = listener;
      showcase ??= Promise.all([
        import("vite"),
        import("./project-vite.mts"),
        import("./artifact-preview-server.mts"),
      ])
        .then(
          async ([
            { createServer },
            { projectVite },
            { serveArtifactPreviews },
          ]) => {
            const config = projectVite(root, selected.id, baseURL);
            artifacts = await serveArtifactPreviews(
              selected.project,
              async () => readCatalog((await showcase)!),
              () =>
                JSON.parse(
                  readFileSync(
                    resolve(selected.project, "publish.json"),
                    "utf8",
                  ),
                ),
            );
            return createServer({
              ...config,
              define: {
                ...config.define,
                __DESIGN_ARTIFACT_ORIGIN__: JSON.stringify(artifacts.origin),
              },
              configFile: false,
              base,
              appType: "mpa",
              server: {
                fs: { allow: [root] },
                middlewareMode: true,
                ws: { server: httpServer, path: hmrPath },
              },
            });
          },
        )
        .catch(async (error: unknown) => {
          try {
            await artifacts?.close();
          } finally {
            artifacts = undefined;
            showcase = undefined;
          }
          throw error;
        });
      const vite = await showcase;
      if (res.destroyed || res.writableEnded) {
        return;
      }
      if (pathname.startsWith(designFiles)) {
        let relative: string;
        try {
          relative = decodeURIComponent(pathname.slice(designFiles.length));
        } catch {
          res.writeHead(404).end();
          return;
        }
        if (/\.html?$/iu.test(relative)) {
          const { isIsolatedArtifactDocument } =
            await import("./artifact-preview-server.mts");
          if (isIsolatedArtifactDocument(await readCatalog(vite), relative)) {
            res.writeHead(404).end();
            return;
          }
        }
      }
      return new Promise<void>((complete, fail) => {
        function settle() {
          res.off("finish", settle);
          res.off("close", settle);
          complete();
        }
        res.once("finish", settle);
        res.once("close", settle);
        vite.middlewares(req, res, (error?: unknown) => {
          if (error) {
            res.off("finish", settle);
            res.off("close", settle);
            fail(error instanceof Error ? error : new Error(String(error)));
            return;
          }
          res.writeHead(404).end();
        });
      });
    },
  });
}
