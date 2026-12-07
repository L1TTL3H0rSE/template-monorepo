import { resolve } from "node:path";

import {
  catalogData as serialize,
  catalogUses,
  withPublication,
  type DesignPublication,
} from "@starter/design-catalog/model";
import { loadCatalog } from "@starter/design-catalog/project-catalog";

export type {
  CatalogItem,
  CatalogSection,
  DesignPublication,
} from "@starter/design-catalog/model";
export { artifactPreviewFile } from "@starter/design-catalog/model";
export const { catalog, descriptors } = loadCatalog(
  resolve(import.meta.dirname, "../../.."),
  "web",
);
export const publicationCatalog = (manifest: DesignPublication) =>
  withPublication(catalog, manifest);
export const catalogUsesFile = (file: string) => catalogUses(catalog, file);
export function catalogData(publication: DesignPublication, editable: boolean) {
  return serialize(catalog, publication, editable);
}
