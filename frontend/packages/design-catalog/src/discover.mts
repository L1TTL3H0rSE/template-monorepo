import { existsSync, globSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, relative, resolve } from "node:path";

import {
  componentId,
  frameGroupsWithExamples,
  stateUsesStandardRenderer,
  type FrameGroup,
} from "./model.ts";

const require = createRequire(import.meta.url);
const portable = (path: string) => path.replaceAll("\\", "/");

export type SourceRoot = {
  directory: string;
  section: "screens" | "components";
  primitive?: boolean;
};

export function frameFiles(root: string) {
  return {
    descriptors: globSync("**/*.frames.ts", { cwd: root }).sort(),
    examples: globSync("**/*.examples/*.vue", { cwd: root }).sort(),
  };
}

export function discoverFrameEntries(
  roots: string[],
  sources: SourceRoot[] = [],
  validateRenderers = true,
) {
  const entries = roots.flatMap((root) => {
    const files = frameFiles(root);
    const descriptors: Record<string, FrameGroup> = {};
    for (const file of files.descriptors) {
      const path = resolve(root, file);
      delete require.cache[path];
      descriptors[portable(file)] = {
        ...require(path).default,
        descriptorFile: portable(path),
      };
    }
    const examples: Record<string, string> = {};
    for (const file of files.examples) {
      examples[portable(file)] = readFileSync(join(root, file), "utf8");
    }
    return frameGroupsWithExamples(descriptors, examples).map((descriptor) => {
      const path = descriptor.descriptorFile!;
      const implementation =
        descriptor.source && resolve(dirname(path), descriptor.source);
      if (validateRenderers && implementation && !existsSync(implementation)) {
        throw new Error(
          `Не найден исходник ${implementation}, указанный в ${path}`,
        );
      }
      const fixture =
        descriptor.fixtureSource &&
        resolve(dirname(path), descriptor.fixtureSource);
      if (validateRenderers && fixture && !existsSync(fixture)) {
        throw new Error(`Не найдены фикстуры ${fixture}, указанные в ${path}`);
      }
      const renderer = path.replace(/\.frames\.ts$/u, ".frame.vue");
      const stateRenderers: Record<string, string> = {};
      for (const [id, state] of Object.entries(descriptor.states)) {
        const example = path.replace(/\.frames\.ts$/u, `.examples/${id}.vue`);
        const file = stateUsesStandardRenderer(state)
          ? implementation
          : existsSync(example) && typeof state !== "string"
            ? example
            : renderer;
        if (!file || !existsSync(file)) {
          if (validateRenderers) {
            throw new Error(
              `Не найден рендерер ${file ?? "source"} для ${descriptor.group}/${id} в ${path}`,
            );
          }
          continue;
        }
        stateRenderers[id] = portable(file);
      }
      return {
        descriptor,
        path,
        implementation: implementation && portable(implementation),
        renderer: existsSync(renderer) ? renderer : undefined,
        stateRenderers,
      };
    });
  });
  const registered = new Set(
    entries.map(({ implementation }) => implementation),
  );
  for (const { directory, section, primitive } of sources) {
    for (const file of globSync("**/[A-Z]*.vue", { cwd: directory }).sort()) {
      if (
        !/^[A-Z][A-Za-z0-9]*\.vue$/u.test(basename(file)) ||
        /\.examples[\\/]/u.test(file)
      ) {
        continue;
      }
      const implementation = portable(resolve(directory, file));
      if (registered.has(implementation)) {
        continue;
      }
      const name = basename(file, ".vue");
      const id = portable(relative(directory, implementation))
        .slice(0, -4)
        .split("/")
        .map(componentId)
        .join("-")
        .replace(/[^a-z0-9-]+/gu, "-");
      const descriptor: FrameGroup = {
        group: section + "/" + id,
        section,
        title: name,
        description: "",
        order: Number.MAX_SAFE_INTEGER,
        primitive: primitive ? name : undefined,
        automatic: true,
        descriptorFile: implementation,
        states: { default: { title: "Базовое превью" } },
      };
      entries.push({
        descriptor,
        path: implementation,
        implementation,
        renderer: undefined,
        stateRenderers: { default: implementation },
      });
    }
  }
  return entries;
}

export function discoverFrames(
  roots: string[],
  sources?: SourceRoot[],
  validateRenderers = true,
) {
  return discoverFrameEntries(roots, sources, validateRenderers).map(
    ({ descriptor }) => descriptor,
  );
}
