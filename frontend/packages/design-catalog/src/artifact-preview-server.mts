import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { extname } from "node:path";

import type { CatalogSection, DesignPublication } from "./model.ts";
import { sourceFile } from "./resources.mts";

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".mp4": "video/mp4",
  ".ogg": "audio/ogg",
  ".mp3": "audio/mpeg",
  ".wasm": "application/wasm",
};

const isolation = [
  "sandbox allow-scripts allow-same-origin",
  "default-src 'none'",
  "base-uri 'self'",
  "frame-src 'self'",
  "form-action 'none'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' blob:",
  "connect-src 'self'",
].join("; ");

export type ArtifactPreviewCatalog = { sections: CatalogSection[] };
const declarations = new WeakMap<
  ArtifactPreviewCatalog,
  Map<string, Set<string>>
>();

function publishedFiles(publication: DesignPublication) {
  const published = new Set(publication.catalog);
  for (const [slug, artifact] of Object.entries(publication.artifacts)) {
    for (const file of [
      artifact.entry,
      ...artifact.files,
      ...(artifact.variantFiles ?? []),
    ]) {
      published.add("prototypes/" + slug + "/" + file);
    }
  }
  return published;
}

function declared(catalog: ArtifactPreviewCatalog) {
  const cached = declarations.get(catalog);
  if (cached) {
    return cached;
  }
  const entries = new Map<string, Set<string>>();
  for (const section of catalog.sections) {
    for (const item of section.items) {
      for (const targets of Object.values(item.artifactTargets ?? {})) {
        for (const target of targets) {
          if (!target.resources?.length) {
            continue;
          }
          const files = entries.get(target.entry) ?? new Set([target.entry]);
          for (const resource of target.resources) {
            files.add(resource);
          }
          entries.set(target.entry, files);
        }
      }
    }
  }
  declarations.set(catalog, entries);
  return entries;
}

export function isIsolatedArtifactDocument(
  catalog: ArtifactPreviewCatalog,
  path: string,
) {
  return (
    /\.html?$/iu.test(path) &&
    [...declared(catalog).values()].some((files) => files.has(path))
  );
}

export async function serveArtifactPreviews(
  root: string,
  catalog: () => ArtifactPreviewCatalog | Promise<ArtifactPreviewCatalog>,
  publication: () => DesignPublication,
) {
  const hostname =
    "opendesign-" + randomBytes(8).toString("hex") + ".localhost";
  const bundles = new Map<string, string>();
  const server = createServer(async (req, res) => {
    res.setHeader("Content-Security-Policy", isolation);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-DNS-Prefetch-Control", "off");
    res.setHeader("Referrer-Policy", "no-referrer");
    try {
      if (
        req.headers.host !== new URL(origin).host ||
        (req.method !== "GET" && req.method !== "HEAD")
      ) {
        res.writeHead(404).end();
        return;
      }
      const request = new URL(req.url ?? "/", origin);
      if (request.origin !== origin) {
        res.writeHead(404).end();
        return;
      }
      const published = publishedFiles(publication());
      const entries = declared(await catalog());
      let file: string;
      let body: Buffer | string;
      if (request.pathname === "/_open") {
        const selection = new URL(
          request.searchParams.get("file") ?? "",
          origin,
        );
        const entry = decodeURIComponent(selection.pathname).slice(1);
        if (
          selection.origin !== origin ||
          !published.has(entry) ||
          !entries.has(entry)
        ) {
          res.writeHead(404).end();
          return;
        }
        const id = createHash("sha256")
          .update(entry)
          .digest("hex")
          .slice(0, 20);
        bundles.set(id, entry);
        const src =
          "/_files/" +
          id +
          selection.pathname +
          selection.search +
          selection.hash;
        const escaped = src
          .replaceAll("&", "&amp;")
          .replaceAll('"', "&quot;")
          .replaceAll("<", "&lt;");
        file = "preview.html";
        body =
          '<!doctype html><meta charset="utf-8"><style>html,body,iframe{border:0;margin:0;width:100%;height:100%;display:block}</style><iframe title="HTML" src="' +
          escaped +
          '"></iframe>';
      } else {
        const match = /^\/_files\/([a-f0-9]+)\/(.+)$/u.exec(request.pathname);
        const entry = match && bundles.get(match[1]!);
        file = match ? decodeURIComponent(match[2]!) : "";
        if (
          !entry ||
          !published.has(entry) ||
          !published.has(file) ||
          !entries.get(entry)?.has(file)
        ) {
          res.writeHead(404).end();
          return;
        }
        body = await readFile(sourceFile(root, file));
      }
      res.setHeader(
        "Content-Type",
        types[extname(file).toLowerCase()] ?? "application/octet-stream",
      );
      res.end(req.method === "HEAD" ? undefined : body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((ready, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", fail);
      ready();
    });
  });
  const origin =
    "http://" + hostname + ":" + (server.address() as AddressInfo).port;
  return {
    origin,
    close: () =>
      new Promise<void>((done, fail) => {
        server.close((error) => (error ? fail(error) : done()));
        server.closeAllConnections();
      }),
  };
}
