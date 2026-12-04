import { feedbackFrame, type FeedbackContext } from "../feedback.ts";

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

export function surfaceScroll(surface: FeedbackSurface) {
  return {
    x: surface.document.defaultView?.scrollX ?? 0,
    y: surface.document.defaultView?.scrollY ?? 0,
  };
}

export function usesDocumentScroll(
  surface: FeedbackSurface,
  target: HTMLElement,
) {
  const { body, documentElement, defaultView } = surface.document;
  for (
    let element: HTMLElement | null = target;
    element;
    element = element.parentElement
  ) {
    if (element === body || element === documentElement) {
      break;
    }
    const style = defaultView?.getComputedStyle(element);
    if (
      style &&
      (/^(fixed|sticky)$/u.test(style.position) ||
        /^(auto|scroll|overlay)$/u.test(style.overflowX) ||
        /^(auto|scroll|overlay)$/u.test(style.overflowY))
    ) {
      return false;
    }
  }
  return true;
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
  const screen = surface.document.querySelector<HTMLElement>(
    "[data-design-screen]",
  );
  const frame = feedbackFrame(context);
  if (
    screen &&
    frame.startsWith("screens/") &&
    screen.dataset.designScreen !== frame
  ) {
    return { reason: "Фрейм перешёл в другое состояние." };
  }
  if (
    screen &&
    context.fixture &&
    screen.dataset.designFixture !== context.fixture
  ) {
    return { reason: "Данные во фрейме изменились." };
  }
  const view = surfaceViewport(surface);
  const bounds = surface.frame.getBoundingClientRect();
  if (!view.width || !view.height || !bounds.width || !bounds.height) {
    return { reason: "Фрейм пока не виден." };
  }
  let x: number;
  let y: number;
  if (context.element) {
    const element = surface.document.querySelector(
      `[data-design-element="${CSS.escape(context.element)}"]`,
    );
    if (!element) {
      return { reason: "Элемента нет в этом состоянии фрейма." };
    }
    const rect = element.getBoundingClientRect();
    if (
      !rect.width ||
      !rect.height ||
      element.checkVisibility?.({
        opacityProperty: true,
        visibilityProperty: true,
      }) === false
    ) {
      return { reason: "Элемент скрыт в текущей вёрстке." };
    }
    const left = Math.max(0, rect.left);
    const top = Math.max(0, rect.top);
    const right = Math.min(view.width, rect.right);
    const bottom = Math.min(view.height, rect.bottom);
    x = (left + right) / 2;
    y = (top + bottom) / 2;
    if (
      right <= left ||
      bottom <= top ||
      !element.contains(surface.document.elementFromPoint(x, y))
    ) {
      return { reason: "Элемент за пределами видимой области фрейма." };
    }
  } else {
    if (
      !context.point ||
      !context.scroll ||
      context.mode === "product" ||
      ![
        context.point.x,
        context.point.y,
        context.scroll.x,
        context.scroll.y,
      ].every(Number.isFinite)
    ) {
      return {
        reason:
          "Для метки нет координат, которые можно восстановить во фрейме.",
      };
    }
    if (
      view.width !== context.viewport.width ||
      view.height !== context.viewport.height
    ) {
      return {
        reason: "Для метки по координатам нужен исходный размер фрейма.",
      };
    }
    const scroll = surfaceScroll(surface);
    x = context.point.x * view.width + context.scroll.x - scroll.x;
    y = context.point.y * view.height + context.scroll.y - scroll.y;
    if (x < 0 || x >= view.width || y < 0 || y >= view.height) {
      return {
        reason: "Метка за пределами видимой области фрейма. Прокрутите фрейм.",
      };
    }
  }

  return {
    pin: {
      left: bounds.left + x * (bounds.width / view.width),
      top: bounds.top + y * (bounds.height / view.height),
    },
  };
}
