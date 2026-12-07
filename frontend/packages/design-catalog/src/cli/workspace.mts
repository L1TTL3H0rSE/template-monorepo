import { existsSync, readdirSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative } from "node:path";

const require = createRequire(import.meta.url);
export interface Workspace {
  root: string;
  id: string;
  directory: string;
  configFile: string;
  project: string;
  env: string;
}

export function assertAppId(id: string) {
  if (
    !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u.test(id) ||
    /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]|components|latest|rev)$/u.test(id)
  ) {
    throw new Error("Недопустимое имя приложения: " + id);
  }
}
export function appIds(root: string, marker = "design.config.ts") {
  const dir = join(root, "applications");
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() && existsSync(join(dir, entry.name, marker)),
    )
    .map((entry) => entry.name)
    .sort();
}
export function workspace(
  input: string,
  selected = process.env.DESIGN_APP,
  validateConfig = true,
): Workspace {
  const root = realpathSync(input);
  const ids = appIds(
    root,
    validateConfig ? "design.config.ts" : "package.json",
  );
  const cwd = relative(root, process.env.INIT_CWD || process.cwd()).replaceAll(
    "\\",
    "/",
  );
  const local = /^applications\/([^/]+)(?:\/|$)/u.exec(cwd)?.[1];
  const id =
    selected ??
    (local && ids.includes(local)
      ? local
      : ids.length === 1
        ? ids[0]
        : undefined);
  if (!id || (id !== "components" && !ids.includes(id))) {
    throw new Error("Укажите --app. Доступные приложения: " + ids.join(", "));
  }
  const common = id === "components";
  if (!common) {
    assertAppId(id);
  }
  const directory = join(root, common ? "packages" : "applications", id);
  const configFile = join(directory, "design.config.ts");
  const project = join(common ? root : directory, "opendesign");
  for (const path of [
    directory,
    configFile,
    project,
    join(project, "opendesign-build"),
    join(project, "prototypes"),
    join(project, "publish.json"),
    join(project, "design-system"),
    join(directory, "design"),
    join(directory, "screens"),
    join(directory, ".env"),
  ]) {
    if (existsSync(path) && realpathSync(path) !== path) {
      throw new Error("Путь проекта ведёт через ссылку: " + path);
    }
  }
  if (!common && validateConfig && require(configFile).default.id !== id) {
    throw new Error("ID должен совпадать с именем папки: " + configFile);
  }
  return {
    root,
    id,
    directory,
    configFile,
    project,
    env: join(directory, ".env"),
  };
}
