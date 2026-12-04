import { resolve } from "node:path";

import { discoverFrames } from "@starter/design-catalog/discover";
import {
  assembleCatalog,
  catalogData as serialize,
  catalogUses,
  withPublication,
  type DesignPublication,
} from "@starter/design-catalog/model";

import { sections } from "./sections.ts";

export type {
  CatalogItem,
  CatalogSection,
  DesignPublication,
} from "@starter/design-catalog/model";
export { artifactPreviewFile } from "@starter/design-catalog/model";
export const descriptors = discoverFrames([
  resolve(import.meta.dirname, "../app"),
  resolve(import.meta.dirname, "../../../packages/components/src"),
]);
export const catalog = assembleCatalog(descriptors, sections);
export const publicationCatalog = (manifest: DesignPublication) =>
  withPublication(catalog, manifest);
export const catalogUsesFile = (file: string) => catalogUses(catalog, file);
export function catalogData(publication: DesignPublication, editable: boolean) {
  return serialize(catalog, publication, editable);
}
