import { inject, type DirectiveBinding, type ObjectDirective } from "vue";

interface DesignMarker {
  frame: string | undefined;
  element?: string;
  fixture?: string;
}

export const designMarkersEnabled = Symbol("designMarkersEnabled");

export function useDesignMarkers() {
  const enabled = inject(designMarkersEnabled, true);

  function designMarkerAttrs(marker: DesignMarker, screen = false) {
    if (enabled) {
      return {
        "data-design-frame": marker.frame,
        "data-design-element": marker.element,
        "data-design-screen": screen ? marker.frame : undefined,
        "data-design-fixture": marker.fixture,
      };
    }
  }

  function mark(
    element: HTMLElement,
    { value, arg }: DirectiveBinding<DesignMarker>,
  ) {
    const attrs = designMarkerAttrs(value, arg === "screen");
    for (const [name, content] of Object.entries(attrs ?? {})) {
      if (content === undefined) {
        element.removeAttribute(name);
      } else {
        element.setAttribute(name, content);
      }
    }
  }

  const vDesignFrame: ObjectDirective<HTMLElement, DesignMarker> = {
    mounted: mark,
    updated: mark,
  };
  return { designMarkerAttrs, vDesignFrame };
}
