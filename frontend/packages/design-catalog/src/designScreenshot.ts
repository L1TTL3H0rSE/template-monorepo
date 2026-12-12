import { privateCaptureSelector } from "./capturePrivacy.ts";

export async function designScreenshot(
  element: HTMLElement,
): Promise<Blob | undefined> {
  const unsafe = () =>
    element.closest(privateCaptureSelector) ||
    element.querySelector(privateCaptureSelector + ",iframe");
  if (unsafe()) {
    return;
  }
  const { toBlob } = await import("html-to-image");
  const ElementClass = element.ownerDocument.defaultView?.Element;
  const rect = element.getBoundingClientRect();
  const scale = Math.min(1, 1500 / Math.max(rect.width, rect.height, 1));
  let timer: number | undefined;
  try {
    const timeout = new Promise<undefined>((resolve) => {
      timer = window.setTimeout(resolve, 6000);
    });
    const image = await Promise.race([
      toBlob(element, {
        pixelRatio: scale,
        filter: (node) =>
          !(
            ElementClass &&
            node instanceof ElementClass &&
            node.hasAttribute("data-design-ui")
          ),
      }),
      timeout,
    ]);
    if (image?.size && image.size <= 2 * 1024 * 1024 && !unsafe()) {
      return image;
    }
  } finally {
    clearTimeout(timer);
  }
}
