import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { z } from "zod";

import { variableCandidates } from "./figma-variables.mts";
import { workspace } from "./workspace.mts";
import {
  checkFigma,
  isSnapshotRevision,
  type FigmaReference,
} from "../figma.ts";
import { componentsPath } from "../workspace-config.mts";

const { values } = parseArgs({
  options: {
    app: { type: "string" },
    url: { type: "string" },
    png: { type: "string" },
    revision: { type: "string" },
    variant: { type: "string" },
    check: { type: "boolean" },
    variables: { type: "boolean" },
  },
});
const { project, root } = workspace(
  fileURLToPath(new URL("../../../../", import.meta.url)),
  values.app,
);
if (!values.url) {
  throw new Error("Укажите --url со ссылкой на узел Figma");
}
const url = new URL(values.url);
const file = /^\/(?:design|file)\/([a-z0-9]+)(?:\/|$)/iu.exec(
  url.pathname,
)?.[1];
const node = url.searchParams.get("node-id")?.replace("-", ":");
if (
  !["www.figma.com", "figma.com"].includes(url.hostname) ||
  url.protocol !== "https:" ||
  !file ||
  !node ||
  !/^\d+:\d+$/u.test(node)
) {
  throw new Error("Нужна ссылка на конкретный узел Figma");
}
let revision = values.revision ?? url.searchParams.get("version-id");
let variant = values.variant;
let bytes: Buffer;
const token =
  values.png || process.stdin.isTTY ? "" : readFileSync(0, "utf8").trim();
async function api(path: string) {
  if (!token) {
    throw new Error(
      "Передайте токен Figma через stdin или укажите локальный --png",
    );
  }
  const response = await fetch("https://api.figma.com/v1/" + path, {
    headers: { "X-Figma-Token": token },
    redirect: "error",
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    throw new Error(
      "Figma API: HTTP " + response.status + ". Прежний снимок сохранён.",
    );
  }
  return response.json();
}
const checkedOn = new Date().toISOString().slice(0, 10);
if (values.png) {
  if (values.check || values.variables) {
    throw new Error("Проверка обновлений и переменных требует доступа к Figma");
  }
  bytes = readFileSync(values.png);
} else {
  const params = new URLSearchParams({ ids: node, depth: "1" });
  if (revision && !values.check) {
    if (isSnapshotRevision(revision)) {
      throw new Error("Для запроса в Figma нужна версия файла, а не хеш PNG");
    }
    params.set("version", revision);
  }
  const result = z
    .object({
      version: z.string(),
      nodes: z.record(
        z.string(),
        z
          .object({
            document: z.object({
              name: z.string(),
              absoluteBoundingBox: z.object({ width: z.number() }).optional(),
            }),
          })
          .nullable(),
      ),
    })
    .parse(await api("files/" + file + "/nodes?" + params));
  const document = result.nodes[node]?.document;
  if (!document) {
    throw new Error("Узел Figma недоступен");
  }
  if (values.check) {
    console.log(
      JSON.stringify(
        {
          file,
          node,
          variant: document.name,
          checkedOn,
          current: result.version,
          pinned: revision,
          changed:
            revision && !isSnapshotRevision(revision)
              ? result.version !== revision
              : null,
        },
        null,
        2,
      ),
    );
    process.exit(0);
  }
  revision = result.version;
  variant ??= document.name;
  const query = new URLSearchParams({
    ids: node,
    version: revision,
    format: "png",
    scale: "1",
  });
  const image = z
    .object({ images: z.record(z.string(), z.string().nullable()) })
    .parse(await api("images/" + file + "?" + query)).images[node];
  if (!image || new URL(image).protocol !== "https:") {
    throw new Error("Figma не вернула снимок");
  }
  const response = await fetch(image, {
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) {
    throw new Error("Снимок Figma недоступен");
  }
  bytes = Buffer.from(await response.arrayBuffer());
  if (values.variables) {
    const meta = z
      .object({
        meta: z.object({
          variables: z.record(
            z.string(),
            z.object({
              name: z.string(),
              variableCollectionId: z.string(),
              resolvedType: z.string(),
              valuesByMode: z.record(z.string(), z.unknown()),
            }),
          ),
        }),
      })
      .parse(await api("files/" + file + "/variables/local")).meta;
    console.error(
      JSON.stringify(
        {
          scope: "Текущая версия файла",
          suggestions: variableCandidates(
            meta.variables,
            JSON.parse(
              readFileSync(
                join(root, componentsPath(root), "src/design-tokens.json"),
                "utf8",
              ),
            ),
          ),
        },
        null,
        2,
      ),
    );
  }
}
if (!variant) {
  throw new Error("Для локального снимка укажите --variant");
}
if (
  bytes.length < 33 ||
  bytes.length > 64 * 1024 * 1024 ||
  !bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) ||
  bytes.toString("ascii", 12, 16) !== "IHDR"
) {
  throw new Error("Ожидается PNG до 64 МБ");
}
const digest = createHash("sha256").update(bytes).digest("hex");
revision ??= "snapshot-" + digest;
const snapshot = "references/" + digest + ".png";
const reference: FigmaReference = checkFigma({
  file,
  node,
  revision,
  variant,
  checkedOn,
  snapshot,
  width: bytes.readUInt32BE(16),
});
const directory = join(project, "references");
mkdirSync(directory, { recursive: true });
if (realpathSync(directory) !== directory) {
  throw new Error("Папка снимков ведёт через ссылку");
}
const path = join(project, snapshot);
if (!existsSync(path)) {
  writeFileSync(path, bytes, { flag: "wx" });
} else if (realpathSync(path) !== path || !readFileSync(path).equals(bytes)) {
  throw new Error("Содержимое сохранённого снимка отличается");
}
console.log(JSON.stringify(reference, null, 2));
