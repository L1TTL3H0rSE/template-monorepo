import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Worker } from "node:worker_threads";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import type { Lookup } from "./mcp-data.mts";

// MCP-клиент может запускать сервер из собственного рабочего каталога.
const root = fileURLToPath(new URL("../../../../", import.meta.url));
const { values } = parseArgs({
  options: { "showcase-url": { type: "string" } },
});

function showcaseUrl() {
  let base = values["showcase-url"];
  if (!base) {
    try {
      const file = join(root, ".cache/opendesign-dev.json");
      const active: { pid: number; url: string } = JSON.parse(
        readFileSync(file, "utf8"),
      );
      if (Number.isSafeInteger(active.pid) && active.pid > 0) {
        process.kill(active.pid, 0);
        base = active.url;
      }
    } catch (error) {
      if (
        !["ENOENT", "ESRCH"].includes(
          (error as NodeJS.ErrnoException).code ?? "",
        )
      ) {
        throw error;
      }
    }
  }
  if (!base) {
    return;
  }
  const url = new URL(base);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  ) {
    throw new Error("Для витрины нужен HTTP(S)-адрес без логина и пароля.");
  }
  return url.href;
}

async function lookup(request: Lookup) {
  const base = showcaseUrl();
  const worker = new Worker(new URL("./mcp-data.mts", import.meta.url), {
    workerData: { root, base, request },
    stdout: true,
  });
  // Сообщения из пользовательских *.frames.ts не должны попадать в JSON-RPC stdout.
  worker.stdout.pipe(process.stderr, { end: false });
  const data = await new Promise<object>((resolve, reject) => {
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", (code) =>
      reject(new Error("Чтение каталога завершилось без ответа: " + code)),
    );
  });
  const result = base
    ? data
    : {
        ...data,
        hint: "Для ссылок запустите pnpm dev в frontend этого проекта или укажите --showcase-url.",
      };
  return { content: [{ type: "text" as const, text: JSON.stringify(result) }] };
}

const server = new McpServer({ name: "opendesign", version: "1.0.0" });
server.registerTool(
  "search_design",
  {
    description:
      "Найти компоненты, экраны, их состояния, HTML-прототипы и дизайн-токены в каталоге проекта. Возвращает ID и ссылки для просмотра.",
    inputSchema: {
      query: z.string().trim().min(1).max(300),
      kind: z
        .enum(["component", "screen", "state", "token", "prototype"])
        .optional(),
      limit: z.number().int().min(1).max(50).default(15),
    },
    annotations: { readOnlyHint: true },
  },
  lookup,
);
server.registerTool(
  "get_design",
  {
    description:
      "Получить карточку по ID из search_design. Для компонента включает контракт, для состояния — HTML и рабочий Vue-пример, если они есть, для прототипа — HTML, для токена — значение.",
    inputSchema: { id: z.string().trim().min(1).max(512) },
    annotations: { readOnlyHint: true },
  },
  lookup,
);
await server.connect(new StdioServerTransport());
