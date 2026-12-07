import { createHash, randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import {
  access,
  copyFile,
  mkdir,
  open,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, parseEnv } from "node:util";

import { workspace } from "./workspace.mts";

const urlKey = "NUXT_PUBLIC_OPENDESIGN_PROJECT_URL";
const defaultServers = ["http://127.0.0.1:17573", "http://127.0.0.1:7456"];
const systemFiles = [
  "DESIGN.md",
  "tokens.css",
  "components.html",
  "samples.js",
  "catalog.json",
  "manifest.json",
];
const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
const projectRoute = /^\/(?:api\/)?projects\/([\w-]+)(?:\/|$)/u;

function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

function readProject(value: unknown) {
  const project = object(value);
  const { baseDir } = object(project.metadata);
  if (typeof project.id !== "string" || !/^[\w-]+$/u.test(project.id)) {
    throw new Error("OpenDesign вернул проект без корректного ID.");
  }
  return {
    id: project.id,
    baseDir: typeof baseDir === "string" ? baseDir : undefined,
    designSystemId:
      typeof project.designSystemId === "string"
        ? project.designSystemId
        : undefined,
  };
}

function localUrl(value: string): URL {
  const url = URL.canParse(value) ? new URL(value) : undefined;
  if (
    !url ||
    !["http:", "https:"].includes(url.protocol) ||
    !localHosts.has(url.hostname) ||
    url.username ||
    url.password
  ) {
    throw new Error(
      "Укажите HTTP(S)-адрес локального редактора OpenDesign через --server.",
    );
  }
  return url;
}

async function request(
  origin: string,
  path: string,
  method = "GET",
  body?: Record<string, unknown>,
  allowNotFound = false,
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(origin + path, {
      method,
      headers: body
        ? { "Content-Type": "application/json", Origin: origin }
        : undefined,
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
  } catch (cause) {
    throw new Error(
      `Нет ответа от OpenDesign на ${origin}. Запустите редактор или укажите его адрес через --server.`,
      { cause },
    );
  }
  if (allowNotFound && response.status === 404) {
    return {};
  }
  const data = object(await response.json().catch(() => undefined));
  if (!response.ok) {
    const message = object(data.error).message ?? data.error;
    const hint =
      path === "/api/import/folder" && response.status === 403
        ? " Откройте frontend/opendesign в редакторе через Open Folder и повторите команду."
        : "";
    throw new Error(
      `${method} ${path}: HTTP ${response.status}${typeof message === "string" ? ` · ${message}` : ""}.${hint}`,
    );
  }
  return data;
}

async function findServer(origins: string[]) {
  const failures: string[] = [];
  for (const origin of origins) {
    try {
      const { projects } = await request(origin, "/api/projects");
      if (!Array.isArray(projects)) {
        throw new Error(`${origin} не вернул список проектов OpenDesign.`);
      }
      return { origin, projects: projects.map(readProject) };
    } catch (error) {
      failures.push((error as Error).message);
    }
  }
  throw new Error(failures.join("\n"));
}

function pathIdentity(path: string) {
  const exact = realpathSync.native(path);
  return process.platform === "win32" ? exact.toLowerCase() : exact;
}

function projectMatches(path: string | undefined, identity: string) {
  if (!path || !isAbsolute(path)) {
    return false;
  }
  try {
    return pathIdentity(path) === identity;
  } catch {
    return false;
  }
}

function systemPath(id: string) {
  return `/api/design-systems/${encodeURIComponent(id)}`;
}

async function systemFile(origin: string, id: string, name: string) {
  const data = await request(
    origin,
    `${systemPath(id)}/file?${new URLSearchParams({ path: name })}`,
    "GET",
    undefined,
    true,
  );
  return object(data.file).content;
}

async function linksDirectory(origin: string, id: string, directory: string) {
  // Содержимое двух клонов может совпадать. Уникальный файл проверяет саму привязку.
  const token = randomUUID();
  const name = `setup-${token}.md`;
  const probe = join(directory, name);
  await writeFile(probe, token, { flag: "wx" });
  try {
    return (await systemFile(origin, id, name)) === token;
  } finally {
    await rm(probe, { force: true });
  }
}

async function connectSystem(
  origin: string,
  source: string,
  staged: string,
  legacyId: string | undefined,
) {
  if (
    legacyId === "user:design-system" &&
    (await linksDirectory(origin, legacyId, source))
  ) {
    const metadata = await systemFile(origin, legacyId, "metadata.json");
    const mode =
      typeof metadata === "string" ? object(JSON.parse(metadata)) : {};
    if (mode.status === "published" && mode.artifactMode === "agent-managed") {
      return legacyId;
    }
  }

  const id = `user:${basename(staged)}`;
  const current = await request(origin, systemPath(id), "GET", undefined, true);
  await mkdir(staged, { recursive: true });
  if (current.id !== undefined && !(await linksDirectory(origin, id, staged))) {
    throw new Error(`Дизайн-система ${id} уже подключена из другого каталога.`);
  }
  const manifest = object(
    JSON.parse(await readFile(join(source, "manifest.json"), "utf8")),
  );
  const metadataFile = join(staged, "metadata.json");
  const previous = await readOptional(metadataFile);
  const metadata = {
    ...object(previous ? JSON.parse(previous) : undefined),
    title: manifest.name,
    category: manifest.category,
    surface: "web",
    status: "published",
    artifactMode: "agent-managed",
  };
  for (const name of systemFiles) {
    await copyFile(join(source, name), join(staged, name));
  }
  const next = JSON.stringify(metadata, null, 2) + "\n";
  if (next !== previous) {
    await replaceFile(metadataFile, next);
  }
  if (current.id === undefined) {
    // Восстановленный каталог мог снова сделать видимой прежнюю локальную ссылку.
    const restored = await request(
      origin,
      systemPath(id),
      "GET",
      undefined,
      true,
    );
    if (restored.id === id && (await linksDirectory(origin, id, staged))) {
      return id;
    }
    const result = await request(
      origin,
      "/api/design-systems/install",
      "POST",
      {
        source: "local",
        path: staged,
      },
    );
    const installed = object(result.designSystem);
    if (installed.id !== id || installed.status !== "published") {
      throw new Error("OpenDesign не опубликовал ожидаемую дизайн-систему.");
    }
  }
  return id;
}

export function updateEnv(contents: string, value: string) {
  const eol = contents.includes("\r\n") ? "\r\n" : "\n";
  // Пропускаем значения соседних переменных целиком, включая многострочные.
  const assignment =
    /^([\uFEFF\t ]*(?:export[\t ]+)?([\w.-]+)[\t ]*=[\t ]*)("(?:\\.|[^"\\])*"|'[^']*'|`[^`]*`|[^\r\n#]*?)([\t ]*(?:#[^\r\n]*)?\r?)$/gmu;
  let updated = contents.replace(
    assignment,
    (
      statement,
      prefix: string,
      key: string,
      _previous: string,
      suffix: string,
    ) => (key === urlKey ? prefix + value + suffix : statement),
  );
  if (updated === contents && parseEnv(updated)[urlKey] !== value) {
    const separator = updated && !updated.endsWith("\n") ? eol : "";
    updated += `${separator}${urlKey}=${value}${eol}`;
  }
  if (parseEnv(updated)[urlKey] !== value) {
    throw new Error(`Не удалось обновить ${urlKey} в .env.`);
  }
  return updated;
}

async function readOptional(path: string) {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
    return "";
  }
}

async function writeEnv(path: string, value: string) {
  const target = await realpath(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") {
      return path;
    }
    throw error;
  });
  const before = await readOptional(target);
  const after = updateEnv(before, value);
  if (before === after) {
    return;
  }
  await replaceFile(target, after);
}

async function replaceFile(path: string, contents: string) {
  const mode = await stat(path).then(
    (file) => file.mode & 0o777,
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") {
        return 0o600;
      }
      throw error;
    },
  );
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, contents, { flag: "wx", mode });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function setup(frontend: string, server: string | undefined) {
  const selected = workspace(frontend);
  const directory = realpathSync.native(selected.project);
  const identity = pathIdentity(directory);
  const envFile = selected.env;
  const source = join(directory, "design-system");
  const staging = join(directory, ".od-frames");
  const fingerprint = createHash("sha256")
    .update(identity)
    .digest("hex")
    .slice(0, 24);
  const staged = join(staging, `starter-${fingerprint}`);
  const lockPath = join(staging, "setup.lock");

  await Promise.all([
    access(join(directory, "opendesign-build", "frame.html")),
    ...systemFiles.map((name) => access(join(source, name))),
  ]).catch((cause) => {
    throw new Error(
      "Файлы витрины не собраны. Выполните pnpm build:opendesign.",
      { cause },
    );
  });
  await mkdir(staging, { recursive: true });
  const lock = await open(lockPath, "wx").catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "EEXIST") {
        throw new Error(
          `Подключение уже запущено. Если прошлый запуск прервался, удалите ${lockPath}.`,
        );
      }
      throw error;
    },
  );
  try {
    const savedUrl = parseEnv(await readOptional(envFile))[urlKey];
    const previous =
      savedUrl && URL.canParse(savedUrl) ? new URL(savedUrl) : undefined;
    const serverUrl = server
      ? localUrl(server)
      : previous
        ? localUrl(previous.href)
        : undefined;
    if (
      server &&
      (serverUrl?.pathname !== "/" || serverUrl.search || serverUrl.hash)
    ) {
      throw new Error(
        "--server принимает адрес редактора без пути, параметров и фрагмента.",
      );
    }
    const { origin, projects } = await findServer(
      serverUrl ? [serverUrl.origin] : defaultServers,
    );
    const currentProjectId =
      previous?.origin === origin
        ? previous.pathname.match(projectRoute)?.[1]
        : undefined;
    const matches = projects.filter((project) =>
      projectMatches(project.baseDir, identity),
    );
    let project =
      matches.find((entry) => entry.id === currentProjectId) ??
      matches.find(
        (entry) => entry.designSystemId === `user:${basename(staged)}`,
      ) ??
      matches.find((entry) => entry.designSystemId === "user:design-system") ??
      matches[0];
    if (!project) {
      const imported = await request(origin, "/api/import/folder", "POST", {
        baseDir: directory,
        name: basename(dirname(frontend)) + " · " + selected.id,
      });
      project = readProject(imported.project);
    }
    if (!projectMatches(project.baseDir, identity)) {
      throw new Error(
        "OpenDesign вернул проект, подключённый к другому каталогу.",
      );
    }
    const designSystemId = await connectSystem(
      origin,
      source,
      staged,
      project.designSystemId,
    );
    if (project.designSystemId !== designSystemId) {
      const response = await request(
        origin,
        `/api/projects/${project.id}`,
        "PATCH",
        { designSystemId },
      );
      if (readProject(response.project).designSystemId !== designSystemId) {
        throw new Error("OpenDesign не привязал дизайн-систему к проекту.");
      }
    }

    const editor = `${origin}/projects/${project.id}`;
    const catalog = `${origin}/api/projects/${project.id}/raw/index.html`;
    await writeEnv(envFile, editor);
    return { editor, catalog };
  } finally {
    await lock.close();
    await rm(lockPath, { force: true });
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const { values } = parseArgs({ options: { server: { type: "string" } } });
    const { editor, catalog } = await setup(process.cwd(), values.server);
    console.log(`Редактор OpenDesign: ${editor}\nВитрина: ${catalog}`);
  } catch (error) {
    console.error(`design:setup: ${(error as Error).message}`);
    process.exitCode = 1;
  }
}
