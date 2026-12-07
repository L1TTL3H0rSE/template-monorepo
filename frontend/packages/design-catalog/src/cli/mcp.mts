import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Worker } from "node:worker_threads";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import type { Lookup } from "./mcp-data.mts";
import { workspace } from "./workspace.mts";
import { isLocalShowcase } from "../accessibility-dev.mts";
import { requestDesignAudit } from "../auditRequest.ts";
import {
  appMeta,
  appMimeType,
  modalResource,
  modalResourceUri,
  modalStateId,
} from "./mcp-modal.mts";

// MCP-клиент может запускать сервер из собственного рабочего каталога.
const root = fileURLToPath(new URL("../../../../", import.meta.url));
const { values } = parseArgs({
  options: { "showcase-url": { type: "string" }, app: { type: "string" } },
});
const selected = workspace(root, values.app);
process.env.DESIGN_APP = selected.id;

async function showcaseUrl() {
  let base = values["showcase-url"];
  if (!base) {
    try {
      const file = join(root, ".cache/opendesign", selected.id + ".json");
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
  try {
    const response = await fetch(new URL("__design_project.json", url), {
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (
      response.ok &&
      ((await response.json()) as { id?: string }).id === selected.id
    ) {
      return url.href;
    }
  } catch {
    // После перезапуска тот же порт может принадлежать другой SPA.
    return;
  }
}

async function lookup(request: Lookup) {
  const base = await showcaseUrl();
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
        hint:
          "Витрина недоступна или принадлежит другому проекту. Запустите pnpm dev --app " +
          selected.id +
          " или проверьте --showcase-url.",
      };
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({ app: selected.id, ...result }),
      },
    ],
  };
}

const server = new McpServer({ name: "opendesign", version: "1.0.0" });
server.registerTool(
  "used_by",
  {
    description:
      "Найти прямые Vue-импорты компонента и HTML-пары зарегистрированных состояний, связанных с его использованием.",
    inputSchema: {
      id: z.string().trim().min(1).max(512),
      allApps: z.boolean().optional(),
    },
    annotations: { readOnlyHint: true },
  },
  ({ id, allApps }) => lookup({ id, usages: true, allApps }),
);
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
server.registerResource(
  "OpenDesign Modal",
  modalResourceUri,
  { mimeType: appMimeType, _meta: appMeta },
  () => modalResource(root),
);
server.registerTool(
  "preview_modal",
  {
    description:
      "Открыть интерактивный HTML-фрейм Modal в обычном состоянии. Возвращает карточку со ссылкой на это состояние в витрине.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
    _meta: { ui: { resourceUri: modalResourceUri } },
  },
  () => lookup({ id: modalStateId }),
);
server.registerTool(
  "verify_design",
  {
    description:
      "Запустить axe в локальной dev-витрине для одного зарегистрированного состояния и одной стороны. Возвращает правила и элементы с нарушениями.",
    inputSchema: {
      id: z.string().trim().min(1).max(512),
      side: z.enum(["html", "vue"]),
      device: z.enum(["mobile", "desktop"]).default("desktop"),
      fixture: z.string().min(1).max(512).optional(),
    },
    annotations: { readOnlyHint: true },
  },
  async (selection) => {
    const base = await showcaseUrl();
    if (!base || !isLocalShowcase(new URL(base))) {
      throw new Error(
        "Для проверки откройте локальную dev-витрину этого проекта.",
      );
    }
    const result = await requestDesignAudit(
      base,
      selection,
      AbortSignal.timeout(45_000),
    );
    return { content: [{ type: "text", text: JSON.stringify(result) }] };
  },
);
await server.connect(new StdioServerTransport());
