import "@starter/components/styles";
import { componentsPlugin } from "@starter/components";
import type { FrameGroup } from "@starter/design-catalog/model";
import { createRegistry } from "@starter/design-catalog/registry";
import type { Component, App } from "vue";

import FrameLink from "./FrameLink.vue";
import AppShell from "../app/components/AppShell.vue";

const descriptors = import.meta.glob<FrameGroup>(
  ["../app/**/*.frames.ts", "../../../packages/components/src/**/*.frames.ts"],
  { eager: true, import: "default" },
);
const loaders = import.meta.glob<Component>(
  ["../app/**/*.frame.vue", "../../../packages/components/src/**/*.frame.vue"],
  { import: "default" },
);
export const registry = createRegistry(descriptors, loaders);
export const primitives = import.meta.glob<Component>(
  "../../../packages/components/src/components/[A-Z]*.vue",
  { import: "default" },
);
export const previewComponents = import.meta.glob<Component>(
  [
    "../app/components/**/*.vue",
    "../../../packages/components/src/components/**/*.vue",
    "!**/*.frame.vue",
    "!**/*.examples/**/*.vue",
  ],
  { import: "default" },
);
export const shell = AppShell;
export function install(app: App) {
  app.use(componentsPlugin, { linkComponent: FrameLink });
}
