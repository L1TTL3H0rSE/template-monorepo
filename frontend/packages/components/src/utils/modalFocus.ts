type OpenDialog = {
  window: HTMLElement;
  opener: Element | null;
};

export const dialogs: OpenDialog[] = [];

export function setActive(dialog: OpenDialog | undefined, active: boolean) {
  if (!dialog) {
    return;
  }
  const overlay = dialog.window.parentElement;
  if (overlay) {
    overlay.inert = !active;
  }
  if (active) {
    dialog.window.setAttribute("aria-modal", "true");
  } else {
    dialog.window.removeAttribute("aria-modal");
  }
}

export function tabbableElements(dialog: HTMLElement) {
  const controls = dialog.querySelectorAll<HTMLElement>(
    'a[href], button, input, select, textarea, summary, [contenteditable="true"], [tabindex]',
  );
  return Array.from(controls)
    .filter(
      (element) =>
        element.tabIndex >= 0 &&
        !element.matches(":disabled") &&
        !element.closest("[inert]") &&
        element.getClientRects().length > 0 &&
        element.ownerDocument.defaultView?.getComputedStyle(element)
          .visibility === "visible",
    )
    .sort(
      (a, b) =>
        (a.tabIndex || Number.MAX_SAFE_INTEGER) -
        (b.tabIndex || Number.MAX_SAFE_INTEGER),
    );
}

export function focusInside(dialog: HTMLElement) {
  const controls = tabbableElements(dialog);
  // Важное действие фокусируем только после открытия диалога. Браузерный
  // autofocus при загрузке страницы может увести фокус из соседнего кадра.
  const first =
    controls.find((control) =>
      control.hasAttribute("data-modal-initial-focus"),
    ) ??
    controls[0] ??
    dialog;
  first.focus({ preventScroll: true });
}
