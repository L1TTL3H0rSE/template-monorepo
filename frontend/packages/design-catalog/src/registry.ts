import { defineAsyncComponent, type Component } from "vue";

import {
  registeredRoutes,
  stateUsesStandardRenderer,
  type FrameGroup,
  type FrameState,
} from "./model";

export function createRegistry(
  descriptors: Record<string, FrameGroup>,
  renderers: Record<string, () => Promise<Component>>,
  assignments: Record<string, Record<string, string>>,
) {
  const frames = new Map<
    string,
    {
      component: Component;
      descriptor: FrameGroup;
      state?: FrameState;
      standard: boolean;
      defaults?: Record<string, unknown>;
    }
  >();
  const routes = registeredRoutes(Object.values(descriptors));
  const components = new Map<string, Component>();
  const bases = new Map(
    Object.values(descriptors)
      .filter((descriptor) => !descriptor.extend)
      .map((descriptor) => [descriptor.group, descriptor]),
  );
  for (const [file, descriptor] of Object.entries(descriptors)) {
    for (const [key, state] of Object.entries(descriptor.states)) {
      const id = descriptor.group + "/" + key;
      if (frames.has(id)) {
        throw new Error("Повторный фрейм: " + id);
      }
      const path = assignments[file]?.[key];
      const load = path && renderers[path];
      if (!load) {
        continue;
      }
      let component = components.get(path);
      if (!component) {
        component = defineAsyncComponent(load);
        components.set(path, component);
      }
      frames.set(id, {
        component,
        descriptor,
        state: typeof state === "string" ? undefined : state,
        standard: stateUsesStandardRenderer(state),
        defaults: {
          ...bases.get(descriptor.group)?.defaults,
          ...descriptor.defaults,
        },
      });
    }
  }
  return { frames, routes };
}
