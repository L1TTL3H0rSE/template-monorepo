import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

import { format } from "prettier";

export const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n";
export async function createFiles(
  directory: string,
  files: Record<string, string>,
) {
  const paths = Object.keys(files).map((file) => resolve(directory, file));
  for (const path of paths) {
    if (!path.startsWith(directory + sep) || existsSync(path)) {
      throw new Error("Файл уже существует или вне проекта: " + path);
    }
    let parent = dirname(path);
    while (!existsSync(parent)) {
      parent = dirname(parent);
    }
    if (realpathSync(parent) !== parent) {
      throw new Error("Папка ведёт через ссылку: " + parent);
    }
  }
  for (const [filepath, body] of Object.entries(files)) {
    if (/\.(?:m?ts|vue)$/u.test(filepath)) {
      files[filepath] = await format(body, { filepath });
    }
  }
  const created: string[] = [];
  try {
    for (const [file, body] of Object.entries(files)) {
      const path = join(directory, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, body, { flag: "wx" });
      created.push(path);
    }
  } catch (error) {
    for (const path of created) {
      unlinkSync(path);
    }
    throw error;
  }
}

export function screenFiles(
  directory: string,
  slug: string,
  title: string,
  component: boolean,
  html: Record<string, string>,
  labels: Record<string, string>,
  existing?: string,
  ready = false,
) {
  const name =
    (/^[0-9]/u.test(slug) ? "Ui" : "") +
    slug
      .split("-")
      .map((part) => part[0]!.toUpperCase() + part.slice(1))
      .join("") +
    (component ? "" : "Screen");
  const section = component ? "components" : "screens";
  const source = existing ?? "screens/" + slug + "/" + name + ".vue";
  const path = resolve(directory, source);
  if (
    !path.startsWith(join(directory, "screens") + sep) ||
    !path.endsWith(".vue") ||
    (existing && (!existsSync(path) || realpathSync(path) !== path))
  ) {
    throw new Error("Укажите существующий Vue-файл в screens/");
  }
  const toSource = relative(join(directory, "design/frames"), path).replaceAll(
    "\\",
    "/",
  );
  const fixture = "../fixtures/" + slug + ".ts";
  const descriptor = {
    source: toSource,
    fixtureSource: fixture,
    group: section + "/" + slug,
    section,
    title,
    description: ready ? "" : "Заготовка. Заполните фикстуры и сверьте с HTML.",
    order: 100,
    states: labels,
    artifacts: html,
  };
  const files: Record<string, string> = {};
  if (!existing) {
    const tag = component ? "span" : "h1";
    files[source] =
      '<script setup lang="ts">\ndefineProps<{ title: string }>();\n</script>\n\n<template>\n  <' +
      tag +
      ">{{ title }}</" +
      tag +
      ">\n</template>\n";
  }
  files["design/fixtures/" + slug + ".ts"] =
    "export default " +
    json(
      Object.fromEntries(
        Object.keys(labels).map((id) => [id, existing ? {} : { title }]),
      ),
    ).trim() +
    ";\n";
  files["design/frames/" + name + ".frames.ts"] =
    "export default " + json(descriptor).trim() + ";\n";
  files["design/frames/" + name + ".frame.vue"] =
    '<script setup lang="ts">\nimport View from ' +
    JSON.stringify(toSource) +
    ";\nimport fixtures from " +
    JSON.stringify(fixture.slice(0, -3)) +
    ';\n\ndefineProps<{ state: keyof typeof fixtures }>();\n</script>\n\n<template>\n  <View v-bind="fixtures[state]" />\n</template>\n';
  return files;
}

export function manifest(dir: string) {
  return JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
    name: string;
  };
}
