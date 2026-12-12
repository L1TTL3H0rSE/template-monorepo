import { readFileSync } from "node:fs";

import { sourceFile } from "./resources.mts";

// Только явно опубликованные синтетические данные. Скрипт нужен и при открытии макета через file://.
export function fixturePath(id: string) {
  if (typeof id !== "string" || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u.test(id)) {
    throw new Error("Недопустимое имя публичной фикстуры: " + id);
  }
  return "design-system/fixtures/" + id + ".js";
}

export function fixtureScript(directory: string, id: string) {
  const file = fixturePath(id);
  const input = sourceFile(directory, "fixtures/" + id + ".json");
  const values = JSON.stringify(JSON.parse(readFileSync(input, "utf8")));
  const content = Buffer.from(
    "(globalThis.designFixtures ??= Object.create(null))[" +
      JSON.stringify(id) +
      "] = JSON.parse(" +
      JSON.stringify(values) +
      ");\n",
  );
  return { file, content };
}

export function verifyFixture(directory: string, project: string, id: string) {
  const fixture = fixtureScript(directory, id);
  if (
    !readFileSync(sourceFile(project, fixture.file)).equals(fixture.content)
  ) {
    throw new Error(
      "Фикстура " + id + " устарела. Запустите pnpm design:prepare.",
    );
  }
  return fixture.file;
}
