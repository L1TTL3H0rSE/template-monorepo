import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import { dirname, posix, resolve } from "node:path";

import type { Nuxt } from "nuxt/schema";
import type { ViteDevServer } from "vite";

interface OpenDesignTab {
  name: string;
  title: string;
  icon: string;
  view: { type: "iframe"; src: string };
}

declare module "nuxt/schema" {
  interface NuxtHooks {
    "devtools:customTabs": (tabs: OpenDesignTab[]) => void;
  }
}

export default function openDesignModule(_options: unknown, nuxt: Nuxt) {
  if (!nuxt.options.dev) {
    return;
  }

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
  const discoveryFile = resolve(
    nuxt.options.rootDir,
    "../../.cache/opendesign-dev.json",
  );
  let discoveryRecord: string | undefined;
  nuxt.hook("listen", async (server, { https }: { https?: unknown }) => {
    listener = server;
    const address = server.address();
    if (!address || typeof address === "string") {
      return;
    }
    const host =
      address.address === "0.0.0.0"
        ? "127.0.0.1"
        : address.address.includes(":")
          ? `[${address.address === "::" ? "::1" : address.address}]`
          : address.address;
    const url = `${https ? "https" : "http"}://${host}:${address.port}${base}`;
    discoveryRecord = JSON.stringify({ url, pid: process.pid });
    const tempFile = `${discoveryFile}.${process.pid}.tmp`;
    await mkdir(dirname(discoveryFile), { recursive: true });
    await writeFile(tempFile, discoveryRecord);
    await rename(tempFile, discoveryFile);
  });
  nuxt.hook("close", async () => {
    closing = true;
    try {
      const vite = await showcase?.catch(() => undefined);
      await vite?.close();
    } finally {
      if (discoveryRecord !== undefined) {
        const current = await readFile(discoveryFile, "utf8").catch(
          (error: NodeJS.ErrnoException) => {
            if (error.code !== "ENOENT") {
              throw error;
            }
          },
        );
        if (current === discoveryRecord) {
          await rm(discoveryFile, { force: true });
        }
      }
    }
  });
  nuxt.options.devServerHandlers.push({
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
      showcase ??= import("vite")
        .then(({ createServer }) =>
          createServer({
            configFile: resolve(nuxt.options.rootDir, "design/vite.config.ts"),
            base,
            appType: "mpa",
            server: {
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
