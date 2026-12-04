import { existsSync, globSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { frameGroupsWithExamples, type FrameGroup } from "./model.ts";

export function discoverFrames(roots: string[]): FrameGroup[] {
  const require = createRequire(import.meta.url);
  return roots.flatMap((root) => {
    const descriptors: Record<string, FrameGroup> = {};
    for (const file of globSync("**/*.frames.ts", { cwd: root }).sort()) {
      const renderer = file.replace(/\.frames\.ts$/u, ".frame.vue");
      if (!existsSync(join(root, renderer))) {
        throw new Error("Не найден рендерер " + renderer);
      }
      descriptors[file.replaceAll("\\", "/")] = require(
        join(root, file),
      ).default;
    }
    const examples: Record<string, string> = {};
    for (const file of globSync("**/*.examples/*.vue", { cwd: root }).sort()) {
      examples[file.replaceAll("\\", "/")] = readFileSync(
        join(root, file),
        "utf8",
      );
    }
    return frameGroupsWithExamples(descriptors, examples);
  });
}
