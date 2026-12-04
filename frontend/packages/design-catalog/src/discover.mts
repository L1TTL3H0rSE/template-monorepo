import { existsSync, globSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import type { FrameGroup } from "./model.ts";

export function discoverFrames(roots: string[]): FrameGroup[] {
  const require = createRequire(import.meta.url);
  return roots.flatMap((root) =>
    globSync("**/*.frames.ts", { cwd: root })
      .sort()
      .map((file) => {
        const renderer = file.replace(/\.frames\.ts$/u, ".frame.vue");
        if (!existsSync(join(root, renderer))) {
          throw new Error("Не найден рендерер " + renderer);
        }
        return require(join(root, file)).default as FrameGroup;
      }),
  );
}
