import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import { designStatuses, type Lookup } from "./mcp-data.mts";
import { clientJson } from "./mcp-privacy.mts";
import { readInWorker } from "./mcp-worker.mts";
import { resolveShowcase } from "./showcase.mts";
import { assertAppId, workspace } from "./workspace.mts";
import { isLocalShowcase } from "../accessibility-dev.mts";
import { fetchAppContract } from "../appContractRequest.ts";
import { requestDesignAudit } from "../auditRequest.ts";
import { requestLiveInspection } from "../liveClient.ts";
import {
  handoffLabel,
  handoffSeconds,
  liveHeader,
  liveResource,
} from "../liveProtocol.ts";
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
const app = values.app ?? workspace(root, undefined, false).id;
if (app !== "components") {
  assertAppId(app);
}
process.env.DESIGN_APP = app;

function showcaseUrl(signal: AbortSignal) {
  return resolveShowcase(root, app, signal, values["showcase-url"]);
}

function requestSignal(caller: AbortSignal) {
  return AbortSignal.any([caller, AbortSignal.timeout(45_000)]);
}

async function localDevelopment(signal: AbortSignal) {
  const { base, revision } = (await showcaseUrl(signal)) ?? {};
  if (revision || !base || !isLocalShowcase(new URL(base))) {
    throw new Error(
      "Для проверки откройте локальную dev-витрину этого проекта.",
    );
  }
  return base;
}

async function lookup(
  request: Lookup,
  extra: { signal: AbortSignal },
  modal = false,
) {
  const signal = requestSignal(extra.signal);
  const { base, revision, a11yErrors } = (await showcaseUrl(signal)) ?? {};
  const hint =
    "Витрина недоступна или принадлежит другому проекту. Запустите pnpm dev --app " +
    app +
    " или проверьте --showcase-url.";
  if (values["showcase-url"] && !base) {
    return reply({ hint, provenance: { mode: "unavailable" } });
  }
  if (modal && revision) {
    throw new Error(
      "Интерактивная модалка доступна только локально. Для опубликованной версии используйте get_design.",
    );
  }
  const data = await readInWorker(
    new URL("./mcp-data.mts", import.meta.url),
    {
      root,
      app,
      base,
      request,
      a11yErrors,
      revision,
    },
    AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  );
  if (
    "id" in request &&
    !request.usages &&
    base &&
    !revision &&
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
          AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
        );
        if (contract) {
          Object.assign(data, { contract });
        }
      } catch {
        signal.throwIfAborted();
        Object.assign(data, {
          contractError:
            "Контракт приложения недоступен. Проверьте dev-витрину.",
        });
      }
    }
  }
  if ("id" in request && request.render) {
    try {
      if (!base || revision || !isLocalShowcase(new URL(base))) {
        throw new Error("Откройте локальную dev-витрину этого проекта.");
      }
      const { rendered } = await requestDesignAudit(
        base,
        {
          id: request.id,
          side: "html",
          device: request.device,
          profile: request.profile,
          variant: request.variant,
          fixture: request.fixture,
        },
        signal,
      );
      Object.assign(data, {
        preview: { kind: "rendered-text", text: rendered },
      });
    } catch (error) {
      signal.throwIfAborted();
      Object.assign(data, {
        preview: {
          kind: "unavailable",
          reason: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }
  return reply(base ? data : { ...data, hint });
}

function reply(result: object) {
  return {
    content: [
      {
        type: "text" as const,
        text: clientJson({ app, ...result }),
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
  ({ id, allApps }, extra) => lookup({ id, usages: true, allApps }, extra),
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
  "get_design_context",
  {
    description:
      "Подобрать для задачи компоненты, модели, события, примеры и токены текущего приложения. exact означает совпадение имени или выбранного фрейма, suggested — предложение по тексту. Подробности доступны в get_design.",
    inputSchema: {
      goal: z.string().trim().min(1).max(600),
      frame: z.string().trim().min(1).max(512).optional(),
      primitives: z
        .array(z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,80}$/u))
        .max(12)
        .optional(),
    },
    annotations: { readOnlyHint: true },
  },
  lookup,
);
async function taskStatus(
  task: string,
  base: string | undefined,
  signal: AbortSignal,
) {
  return reply(
    await readInWorker(
      new URL("../authoring/task-worker.mts", import.meta.url),
      { root, app, request: { operation: "status", task }, base },
      AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    ),
  );
}

server.registerTool(
  "receive_design_task",
  {
    description:
      "По просьбе пользователя дождаться одной задачи из локальной витрины. Назовите пользователю метку подключения перед вызовом. В течение " +
      handoffSeconds +
      " секунд он выбирает задачу и нажимает «Передать» для этой метки. Возвращает тот же контекст, что и get_design_task. Сам вызов не изменяет файлы и не даёт разрешения публиковать результат.",
    inputSchema: {
      label: z
        .string()
        .regex(handoffLabel)
        .describe("Отличимая метка этого запроса, например Каталог-42"),
    },
    annotations: { readOnlyHint: true },
  },
  async ({ label }, extra) => {
    const signal = requestSignal(extra.signal);
    const base = await localDevelopment(signal);
    const response = await fetch(
      new URL(liveResource + "/receive-task", base),
      {
        method: "POST",
        headers: { [liveHeader]: "1", "Content-Type": "application/json" },
        body: JSON.stringify({ app, label }),
        signal,
        redirect: "error",
      },
    );
    if (response.status === 409) {
      throw new Error(
        "Метка занята или уже есть четыре подключения. Попробуйте другую метку или повторите позже.",
      );
    }
    if (!response.ok) {
      throw new Error(
        "Задача не передана. Откройте её в локальной витрине и повторите подключение.",
      );
    }
    const { task } = z
      .strictObject({
        app: z.literal(app),
        task: z.string().regex(/^[a-f0-9]{64}$/u),
      })
      .parse(await response.json());
    return taskStatus(task, base, signal);
  },
);
server.registerTool(
  "get_design_task",
  {
    description:
      "Продолжить сохранённую локальную задачу по ID. Возвращает цель, направление, ссылки на исходники, изменённые файлы, зависимые состояния и результаты проверки. Без текста файлов и комментариев.",
    inputSchema: { task: z.string().regex(/^[a-f0-9]{64}$/u) },
    annotations: { readOnlyHint: true },
  },
  async ({ task }, extra) => {
    const signal = AbortSignal.any([extra.signal, AbortSignal.timeout(15_000)]);
    const showcase = await showcaseUrl(signal);
    if (showcase?.revision || (values["showcase-url"] && !showcase)) {
      throw new Error("Задачи хранятся только в локальной рабочей копии.");
    }
    return taskStatus(task, showcase?.base, signal);
  },
);
server.registerTool(
  "get_design",
  {
    description:
      "Получить карточку по ID из search_design. Для компонента включает контракт, для состояния — HTML и рабочий Vue-пример, если они есть, для прототипа — HTML, для токена — значение.",
    inputSchema: {
      id: z.string().trim().min(1).max(512),
      device: z.string().min(1).max(128).optional(),
      profile: z.string().min(1).max(64).optional(),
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
  async (_, extra) => {
    const source = await showcaseUrl(requestSignal(extra.signal));
    if (source?.revision || (!source && values["showcase-url"])) {
      throw new Error(
        "Интерактивный ресурс Modal доступен только в локальном проекте.",
      );
    }
    return modalResource(root);
  },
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
  (_, extra) => lookup({ id: modalStateId }, extra, true),
);
server.registerTool(
  "inspect_live",
  {
    description:
      "Прочитать метрики открытого фрейма локальной dev-витрины. Одноразовый код выдаёт пользователь в активной вкладке.",
    inputSchema: { code: z.string().regex(/^[a-f0-9]{32}$/u) },
    annotations: { readOnlyHint: true },
  },
  async ({ code }, extra) => {
    const signal = requestSignal(extra.signal);
    const base = await localDevelopment(signal);
    const result = await requestLiveInspection(base, app, code, signal);
    return { content: [{ type: "text", text: JSON.stringify(result) }] };
  },
);
server.registerTool(
  "verify_design",
  {
    description:
      "Запустить axe в локальной dev-витрине для одного зарегистрированного состояния и одной стороны. Возвращает правила и элементы с нарушениями.",
    inputSchema: {
      id: z.string().trim().min(1).max(512),
      side: z
        .enum(["html", "vue", "nuxt"])
        .describe(
          "Сторона nuxt требует dev-сервер приложения и зарегистрированную Nuxt-фикстуру.",
        ),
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
        .optional(),
      profile: z.string().min(1).max(64).optional(),
      fixture: z.string().min(1).max(512).optional(),
    },
    annotations: { readOnlyHint: true },
  },
  async (selection, extra) => {
    const signal = requestSignal(extra.signal);
    const base = await localDevelopment(signal);
    const result = await requestDesignAudit(base, selection, signal);
    const { screenshot, rendered: _, ...details } = result;
    return {
      content: [
        { type: "text" as const, text: clientJson(details) },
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
