import {
  parseSnapshot,
  sha256,
  snapshotFile,
  snapshotRevision,
} from "../snapshot.mts";
import { isArtifactHtmlPath } from "../urls.ts";

const hash = /^[a-f0-9]{64}$/u;
const systemFile = "design-system/catalog.json";

async function download(url: URL, signal?: AbortSignal) {
  const response = await fetch(url, { signal, redirect: "error" });
  if (!response.ok || !response.body) {
    throw new Error(
      `В публикации нет доступного файла ${url.pathname} (HTTP ${response.status}). Повторите design:export.`,
    );
  }
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  const reader = response.body.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    bytes += value.byteLength;
    if (bytes > 16 * 1024 * 1024) {
      await reader.cancel();
      throw new Error("Файл публикации превышает 16 МиБ: " + url.pathname);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function publishedUrl(url: URL, signal: AbortSignal) {
  const directory = new URL(".", url);
  const pinned = /\/rev\/([^/]+)\/$/u.exec(directory.pathname);
  const root = new URL(
    pinned ? "../../" : directory.pathname.endsWith("/latest/") ? "../" : ".",
    directory,
  );
  const revision = pinned
    ? pinned[1]
    : JSON.parse(await download(new URL("revisions.json", root), signal))
        .latest;
  if (typeof revision !== "string" || !hash.test(revision)) {
    throw new Error("Некорректная ревизия опубликованной витрины.");
  }
  return {
    base: new URL(`rev/${revision}/index.html`, root).href,
    revision,
  };
}

export async function publishedCatalog(
  base: string,
  revision: string,
  app: string,
) {
  const text = await download(new URL(snapshotFile, base));
  const snapshot = parseSnapshot(JSON.parse(text), app);
  if (snapshotRevision(snapshot.files, text) !== revision) {
    throw new Error("Снимок каталога не соответствует выбранной ревизии.");
  }
  async function read(file: string) {
    if (
      !Object.hasOwn(snapshot.files, file) ||
      (file !== systemFile && !isArtifactHtmlPath(file))
    ) {
      throw new Error("Файл отсутствует в выбранной ревизии: " + file);
    }
    const path = file.split("/").map(encodeURIComponent).join("/");
    const source = await download(new URL(path, base));
    if (sha256(source) !== snapshot.files[file]) {
      throw new Error("Содержимое файла не совпало со снимком: " + file);
    }
    return source;
  }
  return {
    catalog: snapshot,
    system: await read(systemFile),
    read,
    local: undefined,
    scenarioIds: snapshot.scenarioIdsByFrame,
    provenance: { ...snapshot.provenance, mode: "published", revision },
  };
}
