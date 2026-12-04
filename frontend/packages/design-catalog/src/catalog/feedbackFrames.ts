import type { FeedbackContext } from "../feedback";

export type FeedbackSurface = {
  frame: HTMLIFrameElement;
  document: Document;
  side: FeedbackContext["side"];
};

export function feedbackSurfaces(host: HTMLElement): FeedbackSurface[] {
  const surfaces: FeedbackSurface[] = [];
  for (const frame of host.querySelectorAll<HTMLIFrameElement>(
    "iframe[data-feedback-side]",
  )) {
    const side = frame.dataset.feedbackSide;
    const document = frame.contentDocument;
    if (document?.body && (side === "html" || side === "vue")) {
      surfaces.push({ frame, document, side });
    }
  }
  return surfaces;
}

export function surfaceViewport(surface: FeedbackSurface) {
  return {
    width: surface.frame.clientWidth,
    height: surface.frame.clientHeight,
  };
}

export function pickFeedbackElement(
  surface: FeedbackSurface,
  target: EventTarget | null,
) {
  const view = surface.document.defaultView;
  if (!view || !(target instanceof view.Element)) {
    return surface.document.body;
  }
  const marker = target.closest("[data-design-element]");
  if (marker instanceof view.HTMLElement) {
    return marker;
  }
  return target instanceof view.HTMLElement
    ? target
    : (target.parentElement ?? surface.document.body);
}

export function feedbackPin(
  surface: FeedbackSurface,
  context: FeedbackContext,
) {
  const view = surfaceViewport(surface);
  if (
    view.width !== context.viewport.width ||
    view.height !== context.viewport.height
  ) {
    return;
  }

  const viewportPoint = context.point ?? { x: 0.5, y: 0.5 };
  let x = viewportPoint.x * view.width;
  let y = viewportPoint.y * view.height;
  if (context.element) {
    const element = surface.document.querySelector(
      `[data-design-element="${CSS.escape(context.element)}"]`,
    );
    if (!element?.getClientRects().length) {
      return;
    }
    const rect = element.getBoundingClientRect();
    x = rect.left + rect.width / 2;
    y = rect.top + rect.height / 2;
    if (x < 0 || x > view.width || y < 0 || y > view.height) {
      return;
    }
  }

  const bounds = surface.frame.getBoundingClientRect();
  if (!bounds.width || !bounds.height) {
    return;
  }
  return {
    left: bounds.left + x * (bounds.width / view.width),
    top: bounds.top + y * (bounds.height / view.height),
  };
}
