import { registerHooks } from "node:module";
import { isAbsolute, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parentPort, workerData } from "node:worker_threads";

import { discoverFrameEntries, type SourceRoot } from "./discover.mts";

const { root, roots, sources } = workerData as {
  root: string;
  roots: string[];
  sources: SourceRoot[];
};
const dependencies = new Set<string>();
// Фикстура может импортировать локальный JSON или TS через несколько модулей.
// Наблюдаем реальные импорты текущей версии, включая файлы за пределами design/.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    const result = next(specifier, context);
    if (result.url.startsWith("file:")) {
      const file = fileURLToPath(result.url);
      const path = relative(root, file);
      if (
        !path.startsWith(".." + sep) &&
        !isAbsolute(path) &&
        !path.split(sep).includes("node_modules")
      ) {
        dependencies.add(file);
      }
    }
    return result;
  },
});
try {
  const entries = discoverFrameEntries(roots, sources, false);
  parentPort!.postMessage({
    entries: JSON.stringify(entries),
    dependencies: [...dependencies],
  });
} finally {
  hooks.deregister();
}
