declare const __DESIGN_DEV__: boolean;
declare const __DESIGN_PROJECT__: string;
declare const __DESIGN_COMMON__: boolean;
declare const __DESIGN_SHARED_EDITOR_URL__: string | null;
declare const __DESIGN_EDITOR_URL__: string | null;
declare const __DESIGN_ARTIFACT_ORIGIN__: string | null;
/// <reference types="vite/client" />
declare module "virtual:design-prototype-revisions" {
  const revisions: Record<string, number>;
  export default revisions;
}
declare module "virtual:design-project" {
  import type { App, Component } from "vue";

  import type { createRegistry } from "@starter/design-catalog/registry";
  export const registry: ReturnType<typeof createRegistry>;
  export const shell: Component | null;
  export const primitives: Record<string, () => Promise<Component>>;
  export const previewComponents: Record<string, () => Promise<Component>>;
  export function install(app: App): void;
}
declare module "virtual:design-metadata" {
  import type {
    CatalogSection,
    Viewports,
  } from "@starter/design-catalog/model";
  export const title: string;
  export const appFixtures: Record<string, string | null>;
  export const appRoutes: string[];
  export const catalog: { sections: CatalogSection[]; viewports: Viewports };
}
