import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, posix, resolve, sep } from "node:path";

export function appFixtureRoute(id: string) {
  return "/__opendesign-fixtures/" + id;
}

export function appFixtureUrls(ids: string[], base?: string) {
  return Object.fromEntries(
    ids.map((id) => [
      id,
      base === undefined ? null : posix.join("/", base, appFixtureRoute(id)),
    ]),
  );
}

export function readAppFixtures(directory: string) {
  const file = resolve(directory, "design/fixtures/nuxt.json");
  if (!existsSync(file)) {
    return [];
  }
  const directoryPath = realpathSync(directory);
  const fixtureRoot = resolve(directoryPath, "design/fixtures");
  if (realpathSync(file) !== resolve(fixtureRoot, "nuxt.json")) {
    throw new Error(
      "Список Nuxt-фикстур должен находиться в приложении: " + file,
    );
  }
  const entries: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!entries || typeof entries !== "object" || Array.isArray(entries)) {
    throw new Error(
      "Ожидается объект с ID фреймов и путями к Vue-фикстурам: " + file,
    );
  }
  return Object.entries(entries).map(([id, entry]) => {
    const native =
      typeof entry === "object" &&
      entry !== null &&
      entry.runtime === "route" &&
      Object.keys(entry).every((key) => key === "runtime" || key === "page");
    const source = native ? entry.page : entry;
    if (
      !/^[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*)+$/u.test(id) ||
      typeof source !== "string" ||
      !source.endsWith(".vue") ||
      isAbsolute(source)
    ) {
      throw new Error("Недопустимый ID или путь Nuxt-фикстуры: " + id);
    }
    const component = resolve(fixtureRoot, source);
    if (
      !component.startsWith(fixtureRoot + sep) ||
      !existsSync(component) ||
      realpathSync(component) !== component ||
      !statSync(component).isFile()
    ) {
      throw new Error(
        "Nuxt-фикстура должна находиться внутри design/fixtures: " + id,
      );
    }
    return { id, component, route: appFixtureRoute(id), native };
  });
}
