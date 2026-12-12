import {
  assembleCatalog,
  type FrameGroup,
  type DesignPublication,
  withPublication,
} from "./model.ts";
import { projectSections, type DesignConfig } from "./sections.ts";
import { projectViewports } from "./viewports.ts";

export function resolveCatalog(
  descriptors: FrameGroup[],
  config: DesignConfig,
  breakpoints: Parameters<typeof projectViewports>[0],
) {
  return {
    schemaVersion: 1 as const,
    app: config.id,
    ...assembleCatalog(descriptors, projectSections(config)),
    viewports: projectViewports(breakpoints, config.viewports, config.id),
  };
}

// При публикации и в редакторе меняется только набор видимых состояний.
// Наличие черновиков определяется тем, какие файлы разрешил перечислить родитель.
export function catalogView(
  catalog: ReturnType<typeof resolveCatalog>,
  publication: DesignPublication,
  scope: "published" | "workspace",
  drafts: string[] = [],
) {
  if (catalog.schemaVersion !== 1 || !catalog.app) {
    throw new Error("Неизвестный формат каталога OpenDesign.");
  }
  return withPublication(catalog, publication, scope === "published", drafts);
}
