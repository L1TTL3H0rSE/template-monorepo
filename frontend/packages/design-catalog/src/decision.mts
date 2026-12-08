import { readFileSync } from "node:fs";
import { join } from "node:path";

export function draftDecision(title: string) {
  return `# ${title}

## Задача
${title}

## Варианты
- index.html

## Выбранный вариант

## Причина выбора

## Версия
v1

## Открытые вопросы
Нет.
`;
}

export function readDecisionMetadata(directory: string, entry: string) {
  const file = join(directory, "DECISION.md");
  const source = readFileSync(file, "utf8");
  const sections = new Map<string, string>();
  for (const match of source.matchAll(
    /^## ([^\r\n]+)\r?\n([\s\S]*?)(?=^## |(?![\s\S]))/gmu,
  )) {
    sections.set(match[1]!, match[2]!.trim());
  }
  for (const name of [
    "Задача",
    "Варианты",
    "Выбранный вариант",
    "Причина выбора",
    "Версия",
    "Открытые вопросы",
  ]) {
    if (!sections.get(name)) {
      throw new Error(`${file}: заполните «${name}» перед публикацией.`);
    }
  }
  if (sections.get("Выбранный вариант") !== entry) {
    throw new Error(`${file}: выбранный вариант должен совпадать с ${entry}.`);
  }
  return {
    version: sections.get("Версия")!,
    activeRoute: sections.get("Раздел навигации") || undefined,
  };
}

export function readDecision(directory: string, entry: string) {
  return readDecisionMetadata(directory, entry).version;
}
