import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

import { workspace } from "./cli/workspace.mts";
import { discoverFrames } from "./discover.mts";
import { assembleCatalog, type DesignPublication } from "./model.ts";
import { projectSections, type DesignConfig } from "./sections.ts";

const require = createRequire(import.meta.url);

export function designProject(frontendRoot: string, appId?: string) {
  const selected = workspace(frontendRoot, appId);
  const components = resolve(selected.root, "packages/components");
  const source = resolve(components, "src");
  const config: DesignConfig =
    selected.id === "components"
      ? { id: selected.id, title: "Дизайн-система" }
      : require(selected.configFile).default;
  if (config?.id !== selected.id || !config.title) {
    throw new Error(
      "Укажите id и title в design.config.ts проекта " + selected.id,
    );
  }
  const roots = [resolve(components, "design/frames")];
  if (selected.id !== "components") {
    roots.unshift(resolve(selected.directory, "design/frames"));
  }
  return { ...selected, config, roots, components, source };
}

export function loadCatalog(frontendRoot: string, appId?: string) {
  const selected = designProject(frontendRoot, appId);
  const { catalog, descriptors } = assembleProject(selected);
  const publication = JSON.parse(
    readFileSync(resolve(selected.project, "publish.json"), "utf8"),
  ) as DesignPublication;
  return { ...selected, catalog, descriptors, publication };
}

export function projectCatalog(frontendRoot: string, appId?: string) {
  return assembleProject(designProject(frontendRoot, appId)).catalog;
}

function assembleProject({ config, roots }: ReturnType<typeof designProject>) {
  const descriptors = discoverFrames(roots);
  const catalog = assembleCatalog(descriptors, projectSections(config));
  return { catalog, descriptors };
}
