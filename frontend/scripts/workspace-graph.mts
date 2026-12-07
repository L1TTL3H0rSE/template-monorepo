import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";

export function graph(root: string) {
  const packages = new Map<
    string,
    { path: string; dependencies: string[]; scripts: Record<string, string> }
  >();
  for (const file of globSync(
    ["packages/*/package.json", "applications/*/package.json"],
    { cwd: root },
  ).sort()) {
    const { name, dependencies, devDependencies, scripts } = JSON.parse(
      readFileSync(join(root, file), "utf8"),
    );
    if (packages.has(name)) {
      throw new Error("Повторное имя пакета " + name);
    }
    packages.set(name, {
      path: file.replaceAll("\\", "/").slice(0, -13),
      dependencies: Object.entries({ ...dependencies, ...devDependencies })
        .filter(([, value]) => String(value).startsWith("workspace:"))
        .map(([key]) => key),
      scripts: scripts ?? {},
    });
  }
  return packages;
}

export function dependencies(
  packages: ReturnType<typeof graph>,
  directory: string,
) {
  const result = new Set<string>();
  function visit(path: string) {
    if (result.has(path)) {
      return;
    }
    const entry = [...packages.values()].find((item) => item.path === path);
    if (!entry) {
      throw new Error("Не найден пакет " + path);
    }
    result.add(path);
    for (const name of entry.dependencies) {
      const dep = packages.get(name);
      if (!dep) {
        throw new Error("Не найдена зависимость " + name);
      }
      visit(dep.path);
    }
  }
  visit(directory);
  return result;
}
