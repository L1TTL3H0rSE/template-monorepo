import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Worker } from "node:worker_threads";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import { designStatuses, type Lookup } from "./mcp-data.mts";
import { workspace } from "./workspace.mts";
import { isLocalShowcase } from "../accessibility-dev.mts";
import { fetchAppContract } from "../appContractRequest.ts";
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
    if (response.ok) {
      const project = (await response.json()) as {
        id?: string;
        development?: boolean;
        a11yErrors?: string[];
      };
      if (project.id === selected.id) {
        return {
          base: url.href,
          publishedOnly: project.development !== true,
          a11yErrors:
            project.development &&
            isLocalShowcase(url) &&
            Array.isArray(project.a11yErrors)
              ? project.a11yErrors
              : [],
        };
      }
    }
  } catch {
    // После перезапуска тот же порт может принадлежать другой SPA.
    return;
  }
}

async function lookup(request: Lookup) {
  const { base, publishedOnly, a11yErrors } = (await showcaseUrl()) ?? {};
  const worker = new Worker(new URL("./mcp-data.mts", import.meta.url), {
    workerData: {
      root,
      base,
      request,
      a11yErrors,
      publishedOnly: publishedOnly ?? false,
    },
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
  if (
    "id" in request &&
    !request.usages &&
    base &&
    !publishedOnly &&
    isLocalShowcase(new URL(base)) &&
    !("component" in data && data.component) &&
    !("contract" in data && data.contract)
  ) {
    const frame =
      "kind" in data && data.kind === "state"
        ? request.id
        : "states" in data && Array.isArray(data.states)
          ? data.states[0]?.id
          : undefined;
    if (frame) {
      try {
        const contract = await fetchAppContract(
          base,
          frame,
          AbortSignal.timeout(10000),
        );
        if (contract) {
          Object.assign(data, { contract });
        }
      } catch {
        Object.assign(data, {
          contractError:
            "Контракт приложения недоступен. Проверьте dev-витрину.",
        });
      }
    }
  }
  if ("id" in request && request.render) {
    try {
      if (!base || publishedOnly || !isLocalShowcase(new URL(base))) {
        throw new Error("Откройте локальную dev-витрину этого проекта.");
      }
      const { rendered } = await requestDesignAudit(
        base,
        {
          id: request.id,
          side: "html",
          device: request.device ?? "desktop",
          variant: request.variant,
          fixture: request.fixture,
        },
        AbortSignal.timeout(45000),
      );
      Object.assign(data, {
        preview: { kind: "rendered-text", text: rendered },
      });
    } catch (error) {
      Object.assign(data, {
        preview: {
          kind: "unavailable",
          reason: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }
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
  "design_impact",
  {
    description:
      "Показать затронутые состояния, связи и пробелы по путям от корня frontend. Без списка возвращает покрытие проекта.",
    inputSchema: {
      report: z
        .string()
        .regex(/^[a-f0-9]{64}$/u)
        .optional(),
      changed: z.array(z.string().trim().min(1).max(400)).max(100).default([]),
      allApps: z.boolean().default(false),
    },
    annotations: { readOnlyHint: true },
  },
  lookup,
);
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
      query: z.string().trim().max(300).default(""),
      status: z.enum(designStatuses).optional(),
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
    inputSchema: {
      id: z.string().trim().min(1).max(512),
      device: z.string().min(1).max(128).optional(),
      fixture: z.string().min(1).max(512).optional(),
      variant: z.string().min(1).max(128).optional(),
      render: z
        .boolean()
        .describe(
          "Получить видимый текст HTML в изолированном Chromium локальной витрины",
        )
        .optional(),
    },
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
      scenario: z.string().min(1).max(128).optional(),
      through: z.number().int().positive().max(100).optional(),
      variant: z.string().min(1).max(128).optional(),
      device: z
        .string()
        .min(1)
        .max(128)
        .describe(
          "ID размера проекта, mobile, desktop или ширинаxвысота, например 1365x900",
        )
        .default("desktop"),
      fixture: z.string().min(1).max(512).optional(),
    },
    annotations: { readOnlyHint: true },
  },
  async (selection) => {
    const { base, publishedOnly } = (await showcaseUrl()) ?? {};
    if (publishedOnly || !base || !isLocalShowcase(new URL(base))) {
      throw new Error(
        "Для проверки откройте локальную dev-витрину этого проекта.",
      );
    }
    const result = await requestDesignAudit(
      base,
      selection,
      AbortSignal.timeout(45_000),
    );
    const { screenshot, ...details } = result;
    return {
      content: [
        { type: "text" as const, text: JSON.stringify(details) },
        ...(screenshot
          ? [
              {
                type: "image" as const,
                data: screenshot.split(",")[1]!,
                mimeType: "image/jpeg",
              },
            ]
          : []),
      ],
    };
  },
);
await server.connect(new StdioServerTransport());
