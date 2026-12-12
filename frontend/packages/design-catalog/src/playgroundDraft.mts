import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
  link,
  mkdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

import { parseFragment, serialize, type DefaultTreeAdapterMap } from "parse5";
import { z } from "zod";

import { isLocalShowcase } from "./accessibility-dev.mts";
import { missingAppProps } from "./appContractRequest.ts";
import { conceptRequest, prepareConcept } from "./authoring/concepts.mts";
import { readInWorker } from "./cli/mcp-worker.mts";
import { manifest } from "./cli/scaffold.mts";
import { DesignWriteConflict } from "./designWrite.mts";
import { discoverFrameEntries } from "./discover.mts";
import { playgroundBaseline, type ComponentContract } from "./playground.ts";
import { readExperiment } from "./playgroundExperiment.ts";
import { designProject } from "./project-catalog.mts";
import { sourceFile } from "./resources.mts";
import { designEditorFileUrl, isArtifactHtmlPath } from "./urls.ts";

export const playgroundDraftResource = "__design_draft";
export const playgroundDraftHeader = "x-opendesign-draft";

const slug = z
  .string()
  .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u)
  .max(64)
  .refine((value) => !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/iu.test(value));
const requestSchema = z
  .object({
    operation: z.enum(["prepare", "write"]),
    kind: z.enum(["state", "variant", "html", "link"]),
    slug,
    title: z.string().trim().min(1).max(200),
    experiment: z.string().max(200_000),
    render: z.string().max(200_000).optional(),
    artifact: z.string().max(240).optional(),
    expected: z.string().length(64).optional(),
  })
  .strict();

function contains(root: string, file: string) {
  const part = relative(root, file);
  return (
    part !== "" &&
    part !== ".." &&
    !part.startsWith(".." + sep) &&
    !isAbsolute(part)
  );
}

async function requestBody(req: IncomingMessage) {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > 500_000) {
      throw new Error("Черновик слишком большой.");
    }
    parts.push(chunk);
  }
  return JSON.parse(Buffer.concat(parts).toString()) as unknown;
}

function safeRender(source: string) {
  const safeTags = new Set(
    "a article aside b blockquote br button caption code dd div dl dt em fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr i input label legend li main nav ol option p pre section select small span strong table tbody td textarea th thead tr u ul".split(
      " ",
    ),
  );
  const safeAttrs = new Set(
    "aria-label aria-pressed checked class disabled hidden maxlength multiple name placeholder readonly required role selected title type".split(
      " ",
    ),
  );
  const tree = parseFragment(source);
  function clean(parent: DefaultTreeAdapterMap["parentNode"]) {
    parent.childNodes = parent.childNodes.filter(
      (node) =>
        node.nodeName === "#text" ||
        ("tagName" in node &&
          safeTags.has(node.tagName) &&
          node.namespaceURI === "http://www.w3.org/1999/xhtml"),
    );
    for (const node of parent.childNodes) {
      if ("attrs" in node) {
        node.attrs = node.attrs.filter(({ name }) => safeAttrs.has(name));
        clean(node);
      }
    }
  }
  clean(tree);
  return serialize(tree);
}

async function draft(
  selected: ReturnType<typeof designProject>,
  input: z.infer<typeof requestSchema>,
  appContract?: (
    file: string | undefined,
  ) => Promise<ComponentContract | undefined>,
) {
  const data = JSON.parse(input.experiment);
  if (
    !data ||
    typeof data.frame !== "string" ||
    data.revision !== "dev" ||
    data.project !== selected.id ||
    (data.fixture !== undefined && typeof data.fixture !== "string")
  ) {
    throw new Error("Черновик должен относиться к текущей dev-витрине.");
  }
  const entries = discoverFrameEntries(selected.roots, selected.sources, false);
  const slash = data.frame.lastIndexOf("/");
  const group = data.frame.slice(0, slash);
  const state = data.frame.slice(slash + 1);
  const entry = entries.find(
    ({ descriptor }) =>
      descriptor.group === group && Object.hasOwn(descriptor.states, state),
  );
  const base = entries.find(
    ({ descriptor }) => descriptor.group === group && !descriptor.extend,
  );
  if (!entry || !base) {
    throw new Error("Исходный компонент не найден.");
  }
  const source = entry.implementation ?? base.implementation;
  const primitive = entry.descriptor.primitive;
  const localContracts = resolve(
    selected.root,
    ".cache/design-system.catalog.json",
  );
  const contract = primitive
    ? (
        JSON.parse(
          await readFile(
            existsSync(localContracts)
              ? localContracts
              : resolve(selected.project, "design-system/catalog.json"),
            "utf8",
          ),
        ) as { components: ComponentContract[] }
      ).components.find(({ name }) => name === primitive)
    : input.kind === "state"
      ? await appContract?.(source)
      : undefined;
  if (!contract) {
    throw new Error("Контракт исходного компонента не найден.");
  }
  const checked = readExperiment(
    input.experiment,
    {
      project: selected.id,
      revision: "dev",
      frame: data.frame,
      fixture: data.fixture,
    },
    contract,
  );
  if (Object.keys(checked.errors).length) {
    throw new Error("Параметры черновика несовместимы с текущим контрактом.");
  }

  let directory: string;
  let file: string;
  let content: string;
  let editorAsset: string | undefined;
  if (input.kind === "state") {
    if (
      !source ||
      !contains(selected.root, base.path) ||
      !contains(selected.root, source) ||
      (await realpath(source)) !== resolve(source)
    ) {
      throw new Error(
        "У именованного состояния должен быть исходник и базовый дескриптор в рабочей области.",
      );
    }
    if (
      entries.some(
        ({ descriptor }) =>
          descriptor.group === group &&
          Object.hasOwn(descriptor.states, input.slug),
      )
    ) {
      throw new Error("Такой ID состояния уже занят.");
    }
    directory = resolve(selected.directory, "design/frames");
    const stateDefinition = entry.descriptor.states[state];
    const original =
      typeof stateDefinition === "object" ? stateDefinition : undefined;
    const baseline = playgroundBaseline(contract, {
      props: {
        ...base.descriptor.defaults,
        ...entry.descriptor.defaults,
        ...original?.props,
      },
      slots: original?.slots,
    });
    const props = { ...baseline.values, ...checked.values };
    const missing = missingAppProps(contract, props);
    if (missing.length) {
      throw new Error(
        "Задайте значения для обязательных свойств: " + missing.join(", "),
      );
    }
    if (input.artifact) {
      if (
        !input.artifact.startsWith("prototypes/") ||
        !input.artifact.endsWith(".html")
      ) {
        throw new Error(
          "Укажите HTML-файл в каталоге prototypes этого проекта.",
        );
      }
      sourceFile(selected.project, input.artifact);
    }
    file = resolve(
      directory,
      group.replaceAll("/", "-") + "." + input.slug + ".frames.ts",
    );
    const sourcePath = relative(directory, source).replaceAll("\\", "/");
    const descriptor = JSON.stringify(
      {
        group,
        section: entry.descriptor.section,
        title: entry.descriptor.title,
        description: entry.descriptor.description,
        order: entry.descriptor.order,
        extend: !base.descriptor.automatic,
        primitive: entry.descriptor.primitive,
        source: sourcePath,
        states: {
          ...(base.descriptor.automatic ? base.descriptor.states : {}),
          [input.slug]: {
            title: input.title,
            props,
            slots: { ...baseline.slots, ...checked.slots },
          },
        },
        artifacts: input.artifact
          ? { [input.slug]: input.artifact }
          : undefined,
      },
      null,
      2,
    );
    if (primitive) {
      content = "export default " + descriptor + ";\n";
    } else {
      const { name } = manifest(
        resolve(selected.root, "packages/design-catalog"),
      );
      content =
        `import { defineFrames } from ${JSON.stringify(name + "/model")};\n` +
        `import type View from ${JSON.stringify(sourcePath)};\n\n` +
        "export default defineFrames<InstanceType<typeof View>['$props']>()(" +
        descriptor +
        ");\n";
    }
  } else if (input.kind === "variant" || input.kind === "link") {
    directory = resolve(selected.project, "variants");
    file = resolve(directory, input.slug + ".json");
    if (input.kind === "link") {
      if (
        !input.artifact?.startsWith("prototypes/") ||
        !input.artifact.endsWith(".html")
      ) {
        throw new Error(
          "Укажите HTML-файл в каталоге prototypes этого проекта.",
        );
      }
      sourceFile(selected.project, input.artifact);
      editorAsset = input.artifact;
    }
    content =
      JSON.stringify(
        {
          version: 1,
          project: data.project,
          revision: data.revision,
          frame: data.frame,
          fixture: data.fixture,
          values: checked.values,
          slots: checked.slots,
          axes: checked.axes,
          filters: checked.filters,
          device: checked.device,
          prototype: editorAsset,
          title: input.title,
        },
        null,
        2,
      ) + "\n";
  } else {
    directory = resolve(selected.project, "prototypes");
    editorAsset = "prototypes/" + input.slug + "/index.html";
    file = resolve(selected.project, editorAsset);
    const title = input.title
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
    content = `<!doctype html>\n<html lang="ru">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>${title}</title>\n  <link rel="stylesheet" href="../../design-system/tokens.css">\n</head>\n<body>\n  <main aria-label="HTML-черновик эксперимента">\n    ${safeRender(input.render ?? "")}\n  </main>\n</body>\n</html>\n`;
  }
  const paths = [entry.path, base.path, entry.implementation].filter(
    (path): path is string => !!path,
  );
  if (input.kind === "state" && input.artifact) {
    paths.push(sourceFile(selected.project, input.artifact));
  } else if (input.kind === "link" && editorAsset) {
    paths.push(sourceFile(selected.project, editorAsset));
  }
  const hash = createHash("sha256").update(file).update(content);
  for (const path of new Set(paths)) {
    hash.update(await readFile(path));
  }
  return {
    directory,
    file,
    content,
    editorAsset,
    frame: input.kind === "state" ? group + "/" + input.slug : undefined,
    expected: hash.digest("hex"),
  };
}

async function verifyDirectory(path: string) {
  if ((await realpath(path)) !== path) {
    throw new Error("Каталог черновика ведёт через ссылку.");
  }
}

export async function runPlaygroundDraft(
  workspace: string,
  project: string,
  raw: unknown,
  appContract?: (
    file: string | undefined,
  ) => Promise<ComponentContract | undefined>,
) {
  const selected = designProject(workspace, project);
  const input = requestSchema.parse(raw);
  const result = await draft(selected, input, appContract);
  const path = relative(selected.root, result.file).replaceAll("\\", "/");
  if (input.operation === "prepare") {
    const diff =
      `--- /dev/null\n+++ b/${path}\n` +
      result.content
        .trimEnd()
        .split("\n")
        .map((line) => "+" + line)
        .join("\n");
    return { status: 200, body: { expected: result.expected, diff } };
  }
  if (input.expected !== result.expected) {
    return {
      status: 409,
      body: { error: "Исходники изменились. Подготовьте новый diff." },
    };
  }
  await verifyDirectory(
    input.kind === "state" ? selected.directory : selected.project,
  );
  const parent = dirname(result.file);
  await mkdir(result.directory, { recursive: true });
  await verifyDirectory(result.directory);
  if (parent !== result.directory) {
    await mkdir(parent);
    await verifyDirectory(parent);
  }
  const temporary = result.file + "." + result.expected + ".tmp";
  await writeFile(temporary, result.content, { flag: "wx" });
  try {
    await link(temporary, result.file);
  } finally {
    await rm(temporary, { force: true });
  }
  return {
    status: 201,
    body: { path, frame: result.frame },
    editorAsset: result.editorAsset,
  };
}

export function playgroundDraftHandler(
  workspace: string,
  project: string,
  editor: string | undefined,
  appContract?: (
    file: string | undefined,
  ) => Promise<ComponentContract | undefined>,
  basePath = "/",
) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    const reply = (status: number, body: unknown) =>
      res.writeHead(status).end(JSON.stringify(body));
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    const protocol =
      "encrypted" in req.socket && req.socket.encrypted ? "https:" : "http:";
    const origin = protocol + "//" + (req.headers.host ?? "invalid");
    const referer =
      req.headers.referer && URL.canParse(req.headers.referer)
        ? new URL(req.headers.referer)
        : undefined;
    if (
      req.method !== "POST" ||
      req.headers[playgroundDraftHeader] !== "1" ||
      !req.headers["content-type"]?.startsWith("application/json") ||
      !["127.0.0.1", "::ffff:127.0.0.1", "::1"].includes(
        req.socket.remoteAddress ?? "",
      ) ||
      !URL.canParse(origin) ||
      !isLocalShowcase(new URL(origin)) ||
      !referer ||
      referer.origin !== origin ||
      ![basePath, basePath + "index.html"].includes(referer.pathname) ||
      req.headers.origin !== origin
    ) {
      reply(403, { error: "Запись доступна только в локальной dev-витрине." });
      return;
    }
    function requestSignal(timeoutMs: number) {
      const controller = new AbortController();
      res.once("close", () => controller.abort());
      return AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(timeoutMs),
      ]);
    }

    try {
      const request = await requestBody(req);
      if (
        request &&
        typeof request === "object" &&
        "kind" in request &&
        request.kind === "draft-hash"
      ) {
        const { file } = z
          .object({
            kind: z.literal("draft-hash"),
            file: z
              .string()
              .max(512)
              .startsWith("prototypes/")
              .refine(isArtifactHtmlPath),
          })
          .strict()
          .parse(request);
        const dir = designProject(workspace, project).project;
        const bytes = await readFile(sourceFile(dir, file));
        reply(200, { hash: createHash("sha256").update(bytes).digest("hex") });
        return;
      }
      if (
        request &&
        typeof request === "object" &&
        "kind" in request &&
        request.kind === "token"
      ) {
        const { tokenOperation } = await import("./authoring/token.mts");
        const { kind: _, ...payload } = request;
        reply(
          200,
          await tokenOperation(
            workspace,
            project,
            payload,
            requestSignal(45_000),
          ),
        );
        return;
      }
      if (
        request &&
        typeof request === "object" &&
        "kind" in request &&
        request.kind === "element"
      ) {
        const result = await readInWorker(
          new URL("./authoring/element-worker.mts", import.meta.url),
          { root: workspace, app: project, request },
          AbortSignal.timeout(90_000),
        );
        if ("conflict" in result) {
          throw new DesignWriteConflict();
        }
        reply(200, result);
        return;
      }
      if (
        request &&
        typeof request === "object" &&
        "kind" in request &&
        request.kind === "review"
      ) {
        const { reviewOperation } = await import("./authoring/review.mts");
        const { kind: _, ...payload } = request;
        reply(200, reviewOperation(workspace, project, payload));
        return;
      }
      if (
        request &&
        typeof request === "object" &&
        "kind" in request &&
        request.kind === "choice"
      ) {
        const result = await readInWorker(
          new URL("./authoring/choice-worker.mts", import.meta.url),
          { root: workspace, app: project, request },
          // После подтверждения дожидаемся записи и освобождения блокировки даже при HMR.
          AbortSignal.timeout(90_000),
        );
        reply(200, result);
        return;
      }
      if (
        request &&
        typeof request === "object" &&
        "kind" in request &&
        request.kind === "task"
      ) {
        const { kind: _, ...payload } = request;
        const result = await readInWorker(
          new URL("./authoring/task-worker.mts", import.meta.url),
          {
            root: workspace,
            app: project,
            request: payload,
            base: new URL(basePath, origin).href,
          },
          requestSignal(145_000),
        );
        reply(200, result);
        return;
      }
      if (
        request &&
        typeof request === "object" &&
        "kind" in request &&
        request.kind === "composition-library"
      ) {
        const index = await readInWorker(
          new URL("./authoring/library.mts", import.meta.url),
          { kind: request.kind, root: workspace, app: project },
          requestSignal(15_000),
        );
        reply(200, index);
        return;
      }
      if (
        request &&
        typeof request === "object" &&
        "kind" in request &&
        request.kind === "concept"
      ) {
        const input = conceptRequest.parse(request);
        const draft = prepareConcept(designProject(workspace, project), input);
        if (input.operation === "prepare") {
          reply(200, { ...draft.result, diff: draft.diff() });
        } else {
          const result = draft.save(input.expected ?? "");
          reply(201, {
            ...result,
            editor: designEditorFileUrl(editor, result.entries[0]!),
          });
        }
        return;
      }
      const outcome = await runPlaygroundDraft(
        workspace,
        project,
        request,
        appContract,
      );
      const editorLink =
        outcome.editorAsset && designEditorFileUrl(editor, outcome.editorAsset);
      reply(outcome.status, { ...outcome.body, editor: editorLink });
    } catch (reason) {
      reply(reason instanceof DesignWriteConflict ? 409 : 422, {
        error:
          (reason as NodeJS.ErrnoException).code === "EEXIST"
            ? "Файл уже существует. Выберите другой ID."
            : reason instanceof Error
              ? reason.message
              : String(reason),
      });
    }
  };
}
