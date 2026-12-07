import { existsSync, globSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { frameGroupsWithExamples, type FrameGroup } from "./model.ts";

export function frameFiles(root: string) {
  return {
    descriptors: globSync("**/*.frames.ts", { cwd: root }).sort(),
    examples: globSync("**/*.examples/*.vue", { cwd: root }).sort(),
  };
}

export function discoverFrames(roots: string[]): FrameGroup[] {
  const require = createRequire(import.meta.url);
  return roots.flatMap((root) => {
    const files = frameFiles(root);
    const descriptors: Record<string, FrameGroup> = {};
    for (const file of files.descriptors) {
      const renderer = file.replace(/\.frames\.ts$/u, ".frame.vue");
      if (!existsSync(join(root, renderer))) {
        throw new Error("Не найден рендерер " + renderer);
      }
      descriptors[file.replaceAll("\\", "/")] = require(
        join(root, file),
      ).default;
    }
    const examples: Record<string, string> = {};
    for (const file of files.examples) {
      examples[file.replaceAll("\\", "/")] = readFileSync(
        join(root, file),
        "utf8",
      );
    }
    return frameGroupsWithExamples(descriptors, examples);
  });
}
