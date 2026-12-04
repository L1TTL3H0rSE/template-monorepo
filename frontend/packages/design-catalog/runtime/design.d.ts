declare const __DESIGN_DEV__: boolean;
declare const __DESIGN_EDITOR_URL__: string | null;
/// <reference types="vite/client" />
declare module "virtual:design-project" {
  import type { App, Component } from "vue";

  import type { createRegistry } from "@starter/design-catalog/registry";
  export const registry: ReturnType<typeof createRegistry>;
  export const shell: Component;
  export const primitives: Record<string, () => Promise<Component>>;
  export const previewComponents: Record<string, () => Promise<Component>>;
  export function install(app: App): void;
}
declare module "virtual:design-metadata" {
  import type { CatalogSection } from "@starter/design-catalog/model";
  export const catalog: { sections: CatalogSection[] };
}
