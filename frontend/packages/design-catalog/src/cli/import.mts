import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";

import { format } from "prettier";

import { createFiles, json } from "./scaffold.mts";
import { designerExample, scriptJson } from "./storybook-designer.mts";
import {
  analyzeStory,
  inside,
  safeFile,
  storySources,
} from "./storybook-source.mts";
import { workspace } from "./workspace.mts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    app: { type: "string" },
    "source-root": { type: "string" },
    file: { type: "string", multiple: true },
    group: { type: "string" },
    vue: { type: "string" },
    wrapper: { type: "string", multiple: true },
    "dry-run": { type: "boolean" },
  },
});

function changesDiff(
  path: string,
  previous: string | undefined,
  incoming: string,
) {
  const lines = (content?: string) =>
    content?.replace(/\r?\n$/u, "").split(/\r?\n/u) ?? [];
  const before = lines(previous);
  const after = lines(incoming);
  let head = 0;
  let tail = 0;
  while (
    head < before.length &&
    head < after.length &&
    before[head] === after[head]
  ) {
    head++;
  }
  while (
    head + tail < before.length &&
    head + tail < after.length &&
    before[before.length - tail - 1] === after[after.length - tail - 1]
  ) {
    tail++;
  }
  const start = Math.max(0, head - 3);
  const end = Math.max(0, tail - 3);
  const beforeCount = before.length - start - end;
  const afterCount = after.length - start - end;
  return [
    "--- " + (previous === undefined ? "/dev/null" : "a/" + path),
    "+++ b/" + path,
    `@@ -${beforeCount ? start + 1 : start},${beforeCount} +${afterCount ? start + 1 : start},${afterCount} @@`,
    ...before.slice(start, head).map((line) => " " + line),
    ...before.slice(head, before.length - tail).map((line) => "-" + line),
    ...after.slice(head, after.length - tail).map((line) => "+" + line),
    ...before
      .slice(before.length - tail, before.length - end)
      .map((line) => " " + line),
  ].join("\n");
}

async function main() {
  if (positionals.length !== 1 || positionals[0] !== "storybook") {
    throw new Error(
      "Запуск: pnpm design:import storybook --app timetable --source-root <папка> --dry-run",
    );
  }
  if (!values["dry-run"] && !values.group) {
    throw new Error("Укажите --group из предварительного отчёта --dry-run");
  }
  const target = workspace(process.cwd(), values.app, false);
  const root = realpathSync(resolve(values["source-root"] ?? target.root));
  const sources = storySources(root, values.file ?? []);
  const stories = sources.paths.flatMap((file) => analyzeStory(root, file));
  const groups = [...new Set(stories.map(({ group }) => group))];
  const group =
    values.group &&
    (values.group.startsWith("components/")
      ? values.group
      : "components/storybook-" + values.group);
  if (group && !groups.includes(group)) {
    throw new Error(
      "Группа не найдена: " +
        group +
        ". Доступные группы: " +
        groups.join(", "),
    );
  }
  const selected = stories.filter((story) => !group || story.group === group);
  const report: {
    root: string;
    groups: string[];
    omitted: string[];
    environments: typeof sources.environments;
    stories: typeof stories;
    changes?: {
      path: string;
      result: "create" | "equal" | "conflict";
      current?: string;
      incoming?: string;
      diff?: string;
    }[];
  } = {
    root,
    groups,
    omitted: sources.omitted,
    environments: sources.environments,
    stories: selected,
  };
  if (
    !group ||
    !/^components\/storybook-[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(group)
  ) {
    process.stdout.write(json(report));
    return;
  }
  const wrappers = new Map<string, string>();
  const relativeVue = (directory: string, file: string) => {
    const path = relative(directory, file).replaceAll("\\", "/");
    return path.startsWith(".") ? path : "./" + path;
  };
  const localVue = (file: string) =>
    /\.vue$/u.test(file) &&
    inside(target.root, file) &&
    safeFile(target.root, file);
  for (const spec of values.wrapper ?? []) {
    const at = spec.indexOf("=");
    const name = spec.slice(0, at);
    const file = resolve(target.directory, spec.slice(at + 1));
    const item = selected.find(({ exportName }) => exportName === name);
    if (
      at < 1 ||
      !item ||
      item.result !== "vue-wrapper" ||
      !localVue(file) ||
      wrappers.has(name)
    ) {
      throw new Error(
        "Укажите подтверждённую Vue-обвязку через --wrapper Экспорт=путь: " +
          spec,
      );
    }
    wrappers.set(name, file);
  }
  const portable = selected.filter(
    (item) => item.result === "static" || wrappers.has(item.exportName),
  );
  if (!portable.length) {
    process.stdout.write(json(report));
    if (!values["dry-run"]) {
      throw new Error("В группе нет примеров для автоматической записи");
    }
    return;
  }
  const staticStories = portable.filter(({ result }) => result === "static");
  const component = values.vue
    ? resolve(target.directory, values.vue)
    : staticStories.length
      ? resolve(root, staticStories[0]!.source!)
      : undefined;
  if (staticStories.length && (!component || !localVue(component))) {
    report.omitted.push(
      "Для записи укажите существующий Vue-файл внутри целевого workspace через --vue (относительно приложения или абсолютным путём).",
    );
    process.stdout.write(json(report));
    if (!values["dry-run"]) {
      throw new Error("Требуется исходник в целевом workspace");
    }
    return;
  }
  const origins = new Set(staticStories.map((item) => item.source));
  const frameIds = new Set(selected.map((item) => item.frame));
  const paths = new Set(portable.map((item) => item.path));
  if (
    origins.size > 1 ||
    paths.size !== 1 ||
    frameIds.size !== selected.length
  ) {
    throw new Error("Коллизия ID или разных Vue-компонентов в группе " + group);
  }
  const name = group.split("/")[1]!;
  const descriptor = "design/frames/" + name + ".frames.ts";
  const links = "design/imports/" + name + ".json";
  const source =
    component &&
    relativeVue(join(target.directory, "design/frames"), component);
  const prepared: Record<string, string> = {
    [descriptor]: await format(
      "export default " +
        json({
          source,
          group,
          section: "components",
          title: portable[0]!.title,
          description: "",
          order: 100,
          states: Object.fromEntries(
            portable.map((item) => [
              item.frame.split("/").at(-1),
              wrappers.has(item.exportName)
                ? { title: item.label, renderer: "author" }
                : { title: item.label, props: item.props ?? item.args },
            ]),
          ),
        }) +
        ";",
      { filepath: descriptor },
    ),
    [links]: json({
      source: portable[0]!.path,
      states: Object.fromEntries(
        portable.map((item) => [
          item.storyId,
          {
            frame: item.frame,
            args: item.args,
            argTypes: item.argTypes,
            parameters: item.parameters,
          },
        ]),
      ),
    }),
  };
  for (const item of portable) {
    const wrapper = wrappers.get(item.exportName);
    if (!wrapper) {
      continue;
    }
    const state = item.frame.split("/").at(-1)!;
    const file = "design/frames/" + name + ".examples/" + state + ".vue";
    const imported = relativeVue(
      resolve(target.directory, file, ".."),
      wrapper,
    );
    prepared[file] = await format(
      designerExample(item, imported) ??
        '<script setup lang="ts">\nimport Example from ' +
          scriptJson(imported) +
          ";\nconst initial = " +
          scriptJson(item.props ?? item.args ?? {}) +
          ';</script>\n\n<template>\n<Example v-bind="initial" />\n</template>\n',
      { filepath: file },
    );
  }
  report.changes = Object.entries(prepared).map(([path, incoming]) => {
    const file = join(target.directory, path);
    if (!existsSync(file)) {
      return {
        path,
        result: "create",
        incoming,
        diff: changesDiff(path, undefined, incoming),
      };
    }
    if (!safeFile(target.directory, file)) {
      throw new Error("Недопустимый путь назначения: " + path);
    }
    const current = readFileSync(file, "utf8");
    return current === incoming
      ? { path, result: "equal" }
      : {
          path,
          result: "conflict",
          current,
          incoming,
          diff: changesDiff(path, current, incoming),
        };
  });
  process.stdout.write(json(report));
  if (values["dry-run"]) {
    return;
  }
  if (report.changes.some((change) => change.result === "conflict")) {
    throw new Error("Конфликт импорта. Файлы группы сохранены без изменений");
  }
  const missing = report.changes.filter((change) => change.result === "create");
  await createFiles(
    target.directory,
    Object.fromEntries(missing.map(({ path }) => [path, prepared[path]!])),
  );
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
