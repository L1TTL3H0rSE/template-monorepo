import { defineAsyncComponent, type Component } from "vue";

import { registeredRoutes, type FrameGroup } from "./model";

export function createRegistry(
  descriptors: Record<string, FrameGroup>,
  renderers: Record<string, () => Promise<Component>>,
) {
  const frames = new Map<
    string,
    { component: Component; descriptor: FrameGroup }
  >();
  const routes = registeredRoutes(Object.values(descriptors));
  for (const [file, descriptor] of Object.entries(descriptors)) {
    const load = renderers[file.replace(/\.frames\.ts$/u, ".frame.vue")];
    if (!load) {
      throw new Error("Не найден рендерер " + file);
    }
    const component = defineAsyncComponent(load);
    for (const state of Object.keys(descriptor.states)) {
      const id = descriptor.group + "/" + state;
      if (frames.has(id)) {
        throw new Error("Повторный фрейм: " + id);
      }
      frames.set(id, { component, descriptor });
    }
  }
  return { frames, routes };
}
