import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";

// У workspace один набор токенов, примитивов и общая публикация design-system/.
export function componentsPath(root: string): string {
  const file = join(root, "design.workspace.json");
  if (!existsSync(file)) {
    return "packages/components";
  }
  if (realpathSync(file) !== file) {
    throw new Error("Путь к конфигурации витрины ведёт через ссылку: " + file);
  }
  const config = JSON.parse(readFileSync(file, "utf8"));
  if (config?.version !== 1) {
    throw new Error(
      "Несовместимая версия design.workspace.json: ожидается 1, получена " +
        String(config?.version),
    );
  }
  const path = config.components;
  if (
    typeof path !== "string" ||
    !/^packages\/[a-zA-Z0-9][a-zA-Z0-9._-]*$/u.test(path) ||
    Object.keys(config).some((key) => key !== "version" && key !== "components")
  ) {
    throw new Error(
      'В design.workspace.json укажите { "version": 1, "components": "packages/ui" }',
    );
  }
  const manifest = join(root, path, "package.json");
  if (!existsSync(manifest) || realpathSync(manifest) !== manifest) {
    throw new Error("Не найден локальный пакет дизайн-системы: " + manifest);
  }
  return path;
}
