import { globSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

import { catalogView, resolveCatalog } from "./catalogModel.ts";
import { workspace } from "./cli/workspace.mts";
import { discoverFrames, type SourceRoot } from "./discover.mts";
import type { DesignPublication } from "./model.ts";
import type { DesignConfig } from "./sections.ts";
import { componentsPath } from "./workspace-config.mts";

const require = createRequire(import.meta.url);

export function designProject(frontendRoot: string, appId?: string) {
  const selected = workspace(frontendRoot, appId);
  const components = resolve(selected.root, componentsPath(selected.root));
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
  const sources: SourceRoot[] = [
    {
      directory: resolve(source, "components"),
      section: "components",
      primitive: true,
    },
  ];
  if (selected.id !== "components") {
    sources.push(
      {
        directory: resolve(selected.directory, "app/components"),
        section: "components",
      },
      { directory: resolve(selected.directory, "screens"), section: "screens" },
    );
  }
  return { ...selected, config, roots, components, source, sources };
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
export function draftFiles(project: string) {
  return globSync("prototypes/**/*.html", { cwd: project })
    .map((file) => file.replaceAll("\\", "/"))
    .sort();
}
export function projectView(
  app: ReturnType<typeof loadCatalog>,
  scope: "workspace" | "published" = "workspace",
) {
  return catalogView(
    app.catalog,
    app.publication,
    scope,
    scope === "workspace" ? draftFiles(app.project) : [],
  );
}

function assembleProject({
  config,
  roots,
  source,
  sources,
}: ReturnType<typeof designProject>) {
  const descriptors = discoverFrames(roots, sources, false);
  const tokens = JSON.parse(
    readFileSync(resolve(source, "design-tokens.json"), "utf8"),
  );
  const catalog = resolveCatalog(descriptors, config, tokens.breakpoints);
  return { catalog, descriptors };
}
