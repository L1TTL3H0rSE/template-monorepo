import { resolve } from "node:path";

import { readInWorker } from "./cli/mcp-worker.mts";
import type { discoverFrameEntries } from "./discover.mts";
import type { designProject } from "./project-catalog.mts";

type FrameInputs = Pick<
  ReturnType<typeof designProject>,
  "root" | "roots" | "sources"
>;
type Index = {
  entries: ReturnType<typeof discoverFrameEntries>;
  sources: Map<string, string>;
};

// UI, Vue-фрейм и запрос контракта должны видеть одну и ту же версию.
// При изменении импортов новый воркер получает чистый кеш модулей Node.
export function devFrames({ root, roots, sources }: FrameInputs) {
  let pending: Promise<Index> | undefined;
  let imports = new Set<string>();
  let watch: ((files: string[]) => void) | undefined;
  let worker: AbortController | undefined;

  async function discover() {
    const current = new AbortController();
    worker = current;
    const data = (await readInWorker(
      new URL("./dev-frames-worker.mts", import.meta.url),
      { root, roots, sources },
      AbortSignal.any([current.signal, AbortSignal.timeout(45_000)]),
    )) as { entries: string; dependencies: string[] };
    current.signal.throwIfAborted();
    const entries: Index["entries"] = JSON.parse(data.entries);
    imports = new Set(data.dependencies);
    watch?.(data.dependencies);
    const files = new Map<string, string>();
    for (const { descriptor, implementation } of entries) {
      if (implementation) {
        for (const state of Object.keys(descriptor.states)) {
          files.set(descriptor.group + "/" + state, implementation);
        }
      }
    }
    return { entries, sources: files };
  }
  function read() {
    if (!pending) {
      const next = discover().catch((error: unknown) => {
        if (next === pending) {
          pending = undefined;
        }
        throw error;
      });
      pending = next;
    }
    return pending;
  }
  return {
    read,
    watch(add: (files: string[]) => void) {
      watch = add;
    },
    imported(file: string) {
      return imports.has(resolve(file));
    },
    invalidate() {
      worker?.abort();
      pending = undefined;
    },
  };
}
