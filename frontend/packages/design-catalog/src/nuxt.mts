import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { basename, posix, resolve } from "node:path";

import type { Nuxt } from "nuxt/schema";
import type { ViteDevServer } from "vite";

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
  if (!nuxt.options.dev) {
    return;
  }

  const [{ workspace }, { devDiscovery }] = await Promise.all([
    import("./cli/workspace.mts"),
    import("./dev-discovery.mts"),
  ]);
  const root = resolve(import.meta.dirname, "../../..");
  const selected = workspace(root, basename(nuxt.options.rootDir));

  const { baseURL, buildAssetsDir } = nuxt.options.app;
  const base = posix.join("/", baseURL, "__opendesign/");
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
      await vite?.close();
    } finally {
      await discovery.close();
    }
  });

  const options = nuxt.options as DevOptions;
  options.devServerHandlers.push({
    async handler(event) {
      const { req, res } = event.node;
      const { pathname, search } = new URL(req.url ?? "/", "http://localhost");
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
      showcase ??= Promise.all([import("vite"), import("./project-vite.mts")])
        .then(([{ createServer }, { projectVite }]) =>
          createServer({
            ...projectVite(root, selected.id),
            configFile: false,
            base,
            appType: "mpa",
            server: {
              fs: { allow: [root] },
              middlewareMode: true,
              ws: { server: httpServer, path: hmrPath },
            },
          }),
        )
        .catch((error: unknown) => {
          showcase = undefined;
          throw error;
        });
      const vite = await showcase;
      if (res.destroyed || res.writableEnded) {
        return;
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
