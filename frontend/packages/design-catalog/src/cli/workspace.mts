import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

import type { CatalogSection } from "../model.ts";
export interface CatalogConfig {
  project: string;
  env: string;
  catalog: string;
}
export function workspace(root: string) {
  const config: CatalogConfig = JSON.parse(
    readFileSync(resolve(root, "design.config.json"), "utf8"),
  );
  for (const key of ["project", "env", "catalog"] as const) {
    if (!config[key]) {
      throw new Error("Укажите " + key + " в design.config.json");
    }
  }
  return {
    project: resolve(root, config.project),
    env: resolve(root, config.env),
    catalog: resolve(root, config.catalog),
  };
}
export function projectCatalog(root: string): { sections: CatalogSection[] } {
  return createRequire(import.meta.url)(workspace(root).catalog).catalog;
}
