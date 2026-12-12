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
  const prepared = await prepareFiles(directory, files);
  prepared.write();
}

export async function prepareFiles(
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
  const formatted: Record<string, string> = {};
  for (const [filepath, body] of Object.entries(files)) {
    formatted[filepath] = /\.(?:m?ts|vue)$/u.test(filepath)
      ? await format(body, { filepath })
      : body;
  }
  return { files: formatted, write: () => writeFiles(directory, formatted) };
}

function writeFiles(directory: string, files: Record<string, string>) {
  const created = new Map<string, string>();
  try {
    for (const [file, body] of Object.entries(files)) {
      const path = join(directory, file);
      mkdirSync(dirname(path), { recursive: true });
      if (realpathSync(dirname(path)) !== dirname(path)) {
        throw new Error("Папка ведёт через ссылку: " + dirname(path));
      }
      writeFileSync(path, body, { flag: "wx" });
      created.set(path, body);
    }
  } catch (error) {
    for (const [path, body] of created) {
      // Пока создавался следующий файл, первый могли успеть поправить.
      if (
        existsSync(path) &&
        realpathSync(path) === path &&
        readFileSync(path, "utf8") === body
      ) {
        unlinkSync(path);
      }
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
  activeRoute?: string,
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
  const descriptor = {
    source: toSource,
    group: section + "/" + slug,
    section,
    title,
    description: ready ? "" : "Заготовка. Заполните фикстуры и сверьте с HTML.",
    order: 100,
    defaults: existing ? undefined : { title },
    states: Object.fromEntries(
      Object.entries(labels).map(([id, title]) => [id, { title }]),
    ),
    artifacts: html,
    activeRoute,
  };
  const files: Record<string, string> = {};
  if (!existing) {
    const heading = "<h1>{{ title }}</h1>";
    const content = component
      ? "<span>{{ title }}</span>"
      : activeRoute
        ? heading
        : "<main>" + heading + "</main>";
    files[source] =
      '<script setup lang="ts">\ndefineProps<{ title: string }>();\n</script>\n\n<template>\n  ' +
      content +
      "\n</template>\n";
  }
  const model = manifest(resolve(import.meta.dirname, "../..")).name + "/model";
  files["design/frames/" + name + ".frames.ts"] =
    "import { defineFrames } from " +
    JSON.stringify(model) +
    ";\n\n" +
    "import type View from " +
    JSON.stringify(toSource) +
    ";\n\n" +
    "export default defineFrames<InstanceType<typeof View>['$props']>()(" +
    json(descriptor).trim() +
    ");\n";
  return files;
}

export function manifest(dir: string) {
  return JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
    name: string;
  };
}
