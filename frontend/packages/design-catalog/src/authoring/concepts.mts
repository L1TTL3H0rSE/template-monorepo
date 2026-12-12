import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";

import { z } from "zod";

import { compose, compositionFile } from "./composition.mts";
import { renderConcept } from "./layout-template.mts";
import { layouts, type Layout } from "./layouts.ts";
import type { Workspace } from "../cli/workspace.mts";
import { draftDecision } from "../decision.mts";
import {
  captureDesignBase,
  changesDiff,
  withDesignWrite,
} from "../designWrite.mts";
import type { DesignPublication } from "../model.ts";
import { localResources, sourceFile } from "../resources.mts";
import { sha256 } from "../snapshot.mts";

const slug = z
  .string()
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u)
  .refine((value) => !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/u.test(value));
const plain = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^\p{Cc}]+$/u);
const layout = z.custom<Layout>(
  (value) => typeof value === "string" && Object.hasOwn(layouts, value),
);
export const conceptRequest = z
  .object({
    kind: z.literal("concept"),
    operation: z.enum(["prepare", "write"]),
    slug,
    title: plain,
    brief: z.string().trim().max(2000).optional(),
    component: z.boolean().optional(),
    layouts: z.array(layout).min(1).max(5).optional(),
    from: z.string().max(240).regex(compositionFile).optional(),
    parts: z
      .array(
        z
          .object({
            file: z.string().max(240).regex(compositionFile),
            part: slug,
            append: z.boolean(),
          })
          .strict(),
      )
      .max(12)
      .optional(),
    expected: z
      .string()
      .regex(/^[a-f0-9]{64}$/u)
      .optional(),
  })
  .strict();
type Draft = z.infer<typeof conceptRequest>;

function copySource(project: string, from: string) {
  const source = from.split("/")[1]!;
  const parent = "prototypes/" + source + "/";
  const files = new Map<string, Buffer>();
  let total = 0;
  const pending = new Set([from]);
  // Скрипт может назначить iframe.src или импортировать модуль после клика.
  // Только variantFiles относятся к выбранному entry. В files бывают старые версии.
  const publication: DesignPublication | undefined = existsSync(
    join(project, "publish.json"),
  )
    ? JSON.parse(readFileSync(sourceFile(project, "publish.json"), "utf8"))
    : undefined;
  const artifact = publication?.artifacts[source];
  const selected =
    artifact && parent + artifact.entry === from ? artifact : undefined;
  for (const file of selected?.variantFiles ?? []) {
    pending.add(parent + file);
  }
  for (const name of pending) {
    if (name.startsWith("design-system/")) {
      sourceFile(project, name);
      continue;
    }
    if (
      !name.startsWith(parent) ||
      !/(?:\.(?:html?|css|js|json|svg|jpe?g|png|gif|webp|avif|woff2?)|[/_-]license\.txt)$/iu.test(
        name,
      )
    ) {
      throw new Error("Скопируйте внешний ресурс в папку макета: " + name);
    }
    const file = sourceFile(project, name);
    total += lstatSync(file).size;
    if (total > 16_777_216 || files.size >= 256) {
      throw new Error("Для ответвления выберите макет до 16 МиБ и 256 файлов.");
    }
    files.set(name.slice(parent.length), readFileSync(file));
    for (const dependency of localResources(project, name).keys()) {
      pending.add(dependency);
    }
  }
  const omitted = selected?.variantFiles?.length
    ? []
    : selected?.files.filter((file) => !files.has(file));
  const warning = omitted?.length
    ? "В копию входят HTML и ресурсы, на которые ссылаются HTML и CSS. За пределами копии остаются файлы из files " +
      JSON.stringify(omitted) +
      ". Укажите ресурсы, загружаемые через JavaScript, в variantFiles выбранного варианта в publish.json."
    : undefined;
  return { files, warning };
}

function draftFiles(project: string, input: Draft) {
  if (input.layouts && input.from) {
    throw new Error("Выберите либо готовый источник, либо новые варианты.");
  }
  const parents: string[] = [];
  const branch = input.from ? copySource(project, input.from) : undefined;
  const files = branch?.files ?? new Map<string, Buffer>();
  const entries: string[] = [];
  let comparison: string | undefined;
  if (input.from) {
    const entry = [...files.keys()][0]!;
    entries.push(entry);
    let html = files.get(entry)!.toString();
    const original = html;
    parents.push(input.from + " @ " + sha256(html));
    for (const [index, part] of (input.parts ?? []).entries()) {
      const file = sourceFile(project, part.file);
      if (lstatSync(file).size > 2_097_152) {
        throw new Error("Уменьшите исходник композиции до 2 МиБ.");
      }
      const source = readFileSync(file, "utf8");
      parents.push(part.file + "#" + part.part + " @ " + sha256(source));
      html = compose(html, source, part.part, part.append, index + 1);
    }
    if (input.parts?.length) {
      comparison =
        original === html
          ? "Выбранные части уже совпадают."
          : changesDiff(input.from, original, html).slice(0, 64_000);
    }
    files.set(entry, Buffer.from(html));
  } else {
    if (input.parts?.length) {
      throw new Error(
        "Для объединения вариантов укажите исходный макет --from.",
      );
    }
    const variants: Layout[] = input.layouts ?? ["blank"];
    if (new Set(variants).size !== variants.length) {
      throw new Error("Варианты в списке повторяются.");
    }
    for (const [index, layout] of variants.entries()) {
      const file = index === 0 ? "index.html" : layout + ".html";
      entries.push(file);
      files.set(
        file,
        Buffer.from(renderConcept(input.title, layout, !!input.component)),
      );
    }
  }
  const notes = draftDecision(input.title).replace(
    "- index.html",
    entries
      .map((file, index) => {
        const id = input.layouts?.[index];
        return "- " + file + (id ? " — " + layouts[id] : "");
      })
      .join("\n"),
  );
  const extra = [
    input.brief &&
      "## Бриф\n" +
        input.brief
          .split(/\r?\n/u)
          .map((line) => "> " + line)
          .join("\n"),
    parents.length &&
      "## Исходники\n" + parents.map((line) => "- " + line).join("\n"),
  ].filter(Boolean);
  files.set(
    "DECISION.md",
    Buffer.from(notes + (extra.length ? "\n" + extra.join("\n\n") + "\n" : "")),
  );
  return { files, entries, comparison, warning: branch?.warning };
}

export function prepareConcept(selected: Workspace, data: unknown) {
  const input = conceptRequest.parse(data);
  const { root, project, id } = selected;
  const base = captureDesignBase(root, id);
  const parent = join(project, "prototypes");
  const folder = join(parent, input.slug);
  if (lstatSync(folder, { throwIfNoEntry: false })) {
    throw new Error(
      "Папка prototypes/" +
        input.slug +
        " уже существует. Выберите другое имя.",
    );
  }
  const { files, entries, comparison, warning } = draftFiles(project, input);
  const path = relative(root, folder).replaceAll("\\", "/");
  const payload = {
    path,
    files: [...files].map(([file, source]) => [file, sha256(source)]),
  };
  const expected = base(payload);
  const publishedEntries = entries.map(
    (file) => "prototypes/" + input.slug + "/" + file,
  );
  const result = {
    entries: publishedEntries,
    expected,
    path,
    warning,
    comparison,
    files: [...files.keys()].map((file) => path + "/" + file),
  };
  const diff = () =>
    [...files]
      .map(([file, source]) =>
        /\.(?:html|css|js|md|json)$/iu.test(file) && source.length <= 64_000
          ? changesDiff(path + "/" + file, undefined, source.toString())
          : "+ " +
            file +
            " (" +
            source.length +
            " байт, sha256 " +
            sha256(source) +
            ")",
      )
      .join("\n");
  function save(expectedVersion: string) {
    return withDesignWrite(root, id, payload, expectedVersion, (staging) => {
      const next = join(staging, "draft");
      for (const [file, contents] of files) {
        const name = join(next, file);
        mkdirSync(dirname(name), { recursive: true });
        writeFileSync(name, contents, { flag: "wx" });
      }
      if (!existsSync(parent)) {
        mkdirSync(parent);
      }
      if (
        realpathSync(parent) !== parent ||
        lstatSync(folder, { throwIfNoEntry: false })
      ) {
        throw new Error("Путь к макету занят или ведёт через ссылку.");
      }
      renameSync(next, folder);
      return result;
    });
  }
  return { result, diff, save };
}
