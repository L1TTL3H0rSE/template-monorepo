import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { sourceFile } from "./resources.mts";

export function draftDecision(title: string) {
  return `# ${title}

## Задача
${title}

## Варианты
- index.html

## Выбранный вариант

## Причина выбора

## Открытые вопросы
Нет.
`;
}

export function selectConcept(source: string, entry: string, reason: string) {
  const choice = reason.trim();
  if (
    !choice ||
    choice.length > 1500 ||
    /\p{Cc}/u.test(choice) ||
    /^## /u.test(choice)
  ) {
    throw new Error("Укажите причину выбора одной строкой до 1500 знаков.");
  }
  const parts = source.split(/(?=^## )/gmu);
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  for (const [heading, value] of [
    ["Выбранный вариант", entry],
    ["Причина выбора", choice],
  ] as const) {
    const titles = parts.filter((part) =>
      part.startsWith("## " + heading + newline),
    );
    if (titles.length !== 1) {
      throw new Error("В DECISION.md нужен один раздел «" + heading + "».");
    }
    parts[parts.indexOf(titles[0]!)] = ["## " + heading, value, "", ""].join(
      newline,
    );
  }
  return parts.join("");
}

export function decisionFile(directory: string) {
  const file = join(directory, "DECISION.md");
  if (!existsSync(file)) {
    throw new Error(
      `Для публикации нужен ${file}. Укажите задачу, варианты, выбранный вариант, причину выбора и открытые вопросы.`,
    );
  }
  return sourceFile(directory, "DECISION.md");
}

export function readDecisionMetadata(
  directory: string,
  entry: string,
  edited?: string,
) {
  const file = join(directory, "DECISION.md");
  const source = edited ?? readFileSync(decisionFile(directory), "utf8");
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
    // У старых публикаций остаются смысловые имена v1/v2. Полное замыкание
    // ресурсов и фикстур независимо фиксирует immutable-ревизия экспорта.
    version:
      sections.get("Версия") ||
      "html-" +
        createHash("sha256")
          .update(readFileSync(sourceFile(directory, entry)))
          .digest("hex")
          .slice(0, 12),
    activeRoute: sections.get("Раздел навигации") || undefined,
  };
}

export function readDecision(directory: string, entry: string) {
  return readDecisionMetadata(directory, entry).version;
}
