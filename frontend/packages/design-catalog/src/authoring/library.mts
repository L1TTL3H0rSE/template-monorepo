import { readFileSync, statSync } from "node:fs";
import { parentPort, workerData } from "node:worker_threads";

import { compositionFile, namedParts } from "./composition.mts";
import { catalogStates, stableStateId } from "../catalog/states.ts";
import { frameId } from "../model.ts";
import { draftFiles, loadCatalog, projectView } from "../project-catalog.mts";
import { sourceFile } from "../resources.mts";

// Индекс нужен только при выборе макета. Не обходим HTML на каждый HMR и не
// загружаем в браузер тело прототипа или произвольные значения из формы.
export function compositionLibrary(root: string, app: string) {
  const project = loadCatalog(root, app);
  const links = new Map<string, Set<string>>();
  for (const state of catalogStates(projectView(project).sections)) {
    const key = state.values.join("/");
    const targets =
      state.item.artifactTargets?.[key]?.map((t) => t.entry) ?? [];
    for (const name of [state.artifact, ...targets]) {
      if (!name || !frameId(state.file)) {
        continue;
      }
      const ids = links.get(name) ?? new Set<string>();
      ids.add(stableStateId(state));
      links.set(name, ids);
    }
  }

  const skipped: string[] = [];
  const entries = [];
  for (const file of draftFiles(project.project)) {
    if (!compositionFile.test(file) || file.length > 240) {
      continue;
    }
    const path = sourceFile(project.project, file);
    if (statSync(path).size > 2_097_152) {
      skipped.push(file);
      continue;
    }
    const html = readFileSync(path, "utf8");
    if (!html.includes("data-composition")) {
      continue;
    }
    const parts = namedParts(html);
    if (parts.length) {
      entries.push({ file, parts, frames: [...(links.get(file) ?? [])] });
    }
  }
  return { entries, skipped };
}

export type CompositionLibrary = ReturnType<typeof compositionLibrary>;

if (parentPort && workerData?.kind === "composition-library") {
  parentPort.postMessage(compositionLibrary(workerData.root, workerData.app));
}
