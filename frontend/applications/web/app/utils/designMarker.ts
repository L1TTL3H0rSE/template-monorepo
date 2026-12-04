import type { ObjectDirective } from "vue";

interface DesignMarker {
  frame: string;
  element?: string;
}

export function designMarkerAttrs(marker: DesignMarker, screen = false) {
  return {
    "data-design-frame": marker.frame,
    "data-design-element": marker.element,
    "data-design-screen": screen ? marker.frame : undefined,
  };
}

function mark(
  element: HTMLElement,
  {
    value,
    arg,
  }: Parameters<
    NonNullable<ObjectDirective<HTMLElement, DesignMarker>["mounted"]>
  >[1],
) {
  const attrs = designMarkerAttrs(value, arg === "screen");
  for (const [name, content] of Object.entries(attrs)) {
    if (content === undefined) {
      element.removeAttribute(name);
    } else {
      element.setAttribute(name, content);
    }
  }
}

export const vDesignFrame: ObjectDirective<HTMLElement, DesignMarker> = {
  mounted: mark,
  updated: mark,
  getSSRProps: ({ value, arg }) => designMarkerAttrs(value, arg === "screen"),
};
