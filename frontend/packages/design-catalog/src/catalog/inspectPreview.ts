import type { LiveSession, LiveSnapshot } from "../liveClient";
import {
  inspectedRoles,
  liveEvents,
  privateName,
  safeMarker,
  safeScreen,
} from "../liveProtocol";
import { measureElement } from "./measureElement";

type Target = NonNullable<LiveSnapshot["focus"]>;
const interactive =
  "button, input, select, textarea, a[href], [role], dialog, h1, h2, h3, [data-design-element]";

function sensitive(node: HTMLElement) {
  if (
    node.closest(
      '[data-design-private],[data-design-ui], [contenteditable], [type="password"], [type="hidden"], [type="file"]',
    )
  ) {
    return true;
  }
  const field = [
    node.id,
    node.getAttribute("name"),
    node.getAttribute("autocomplete"),
    node.getAttribute("aria-label"),
    node.getAttribute("data-design-element"),
  ].join(" ");
  return /pass(word|code)?|пароль|secret|token|payment|credit|cc-|one-time-code|cookie|authorization|credential|otp/iu.test(
    field,
  );
}

function roleOf(node: HTMLElement): Target["role"] {
  const explicit = node.getAttribute("role");
  if (explicit) {
    return inspectedRoles.find((role) => role === explicit) ?? "other";
  }
  switch (node.localName) {
    case "button":
      return "button";
    case "dialog":
      return "dialog";
    case "a":
      return "link";
    case "input": {
      const type = (node as HTMLInputElement).type;
      return type === "checkbox" || type === "radio" ? type : "textbox";
    }
    case "textarea":
      return "textbox";
    case "select":
      return "combobox";
    case "h1":
    case "h2":
    case "h3":
      return "heading";
    default:
      return "other";
  }
}

function accessibleName(node: HTMLElement) {
  const label =
    node.getAttribute("aria-label") ||
    node
      .getAttribute("aria-labelledby")
      ?.split(/\s+/u)
      .map((id) => node.ownerDocument.getElementById(id)?.textContent)
      .join(" ") ||
    ("labels" in node
      ? (node as HTMLInputElement).labels?.[0]?.textContent
      : node.textContent);
  return label?.trim().replace(/\s+/gu, " ");
}

export function inspectable(node: HTMLElement) {
  if (sensitive(node)) {
    return;
  }
  return node.closest<HTMLElement>(interactive) ?? node;
}

export function pairedTarget(node: HTMLElement, other: Document) {
  const marker = safeMarker(node.dataset.designElement);
  if (marker) {
    const matches = other.querySelectorAll<HTMLElement>(
      '[data-design-element="' + marker + '"]',
    );
    return matches.length === 1 && !sensitive(matches[0]!)
      ? matches[0]
      : undefined;
  }
  const name = accessibleName(node);
  const role = roleOf(node);
  if (role === "other" || !name) {
    return;
  }
  const matches = Array.from(
    other.querySelectorAll<HTMLElement>(interactive),
  ).filter(
    (target) =>
      !sensitive(target) &&
      roleOf(target) === role &&
      accessibleName(target) === name,
  );
  return matches.length === 1 ? matches[0] : undefined;
}

export function inspectMount(
  frame: HTMLIFrameElement,
  doc: Document,
  side: LiveSession["side"],
  signal: AbortSignal,
  refresh: () => void,
) {
  const mount = crypto.randomUUID?.();
  const events = { click: 0, input: 0, change: 0, submit: 0, keydown: 0 };
  const edited = new WeakSet<Element>();
  let errors = 0;
  let revision = 1;
  for (const type of liveEvents) {
    doc.addEventListener(
      type,
      (event) => {
        const node = event.target as HTMLElement | null;
        if (!node?.closest || sensitive(node)) {
          return;
        }
        revision++;
        events[type] = Math.min(100_000, events[type] + 1);
        if (type === "input" || type === "change") {
          edited.add(node);
        }
      },
      { capture: true, passive: true, signal },
    );
  }
  for (const type of ["error", "unhandledrejection"]) {
    doc.defaultView!.addEventListener(
      type,
      () => {
        errors = Math.min(100_000, errors + 1);
        revision++;
      },
      { signal },
    );
  }
  const changes = new MutationObserver(() => {
    revision++;
    refresh();
  });
  changes.observe(doc.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    characterData: true,
  });
  signal.addEventListener("abort", () => changes.disconnect(), { once: true });
  function describe(node: HTMLElement): Target {
    const element = safeMarker(
      node.closest<HTMLElement>("[data-design-element]")?.dataset.designElement,
    );
    return {
      role: roleOf(node),
      element,
      disabled: node.matches(":disabled,[aria-disabled=true]") || undefined,
      checked: node.matches(":checked,[aria-checked=true]") || undefined,
      expanded: node.matches("[aria-expanded=true]") || undefined,
      invalid: node.matches("[aria-invalid=true]") || undefined,
      busy: node.matches("[aria-busy=true]") || undefined,
      required: node.matches("[required],[aria-required=true]") || undefined,
      edited: edited.has(node) || undefined,
    };
  }
  function snapshot(
    identity: LiveSession,
    selected?: HTMLElement,
  ): LiveSnapshot {
    const win = doc.defaultView;
    if (
      !win ||
      signal.aborted ||
      !frame.isConnected ||
      doc !== frame.contentDocument ||
      identity.mount !== mount ||
      identity.side !== side
    ) {
      throw new Error("Фрейм был заменён.");
    }
    const visible: Target[] = [];
    let truncated = false;
    let dialogs = 0;
    let changed = 0;
    for (const node of doc.querySelectorAll<HTMLElement>(interactive)) {
      if (sensitive(node) || node.closest("[hidden],[aria-hidden=true]")) {
        continue;
      }
      const bounds = node.getBoundingClientRect();
      if (
        !bounds.width ||
        !bounds.height ||
        bounds.bottom <= 0 ||
        bounds.right <= 0 ||
        bounds.left >= win.innerWidth ||
        bounds.top >= win.innerHeight ||
        win.getComputedStyle(node).visibility !== "visible"
      ) {
        continue;
      }
      const target = describe(node);
      if (target.role === "dialog") {
        dialogs++;
      }
      if (target.edited) {
        changed++;
      }
      if (visible.length < 40) {
        visible.push(target);
      } else {
        truncated = true;
      }
    }
    const focused = doc.activeElement as HTMLElement | null;
    const screen = doc.querySelector<HTMLElement>("[data-design-screen]")
      ?.dataset.designScreen;
    const result: LiveSnapshot = {
      ...identity,
      mode: "live",
      screenshot: "withheld",
      truncated,
      observedFrame: safeScreen(screen),
      revision,
      events,
      dialogs,
      errors,
      edited: changed,
      viewport: { width: win.innerWidth, height: win.innerHeight },
      visible,
      focus:
        focused && focused !== doc.body && !sensitive(focused)
          ? describe(focused)
          : undefined,
    };
    if (
      selected?.isConnected &&
      selected.ownerDocument === doc &&
      !sensitive(selected)
    ) {
      const { metrics, fontLoaded, tokens, candidates } =
        measureElement(selected);
      result.selected = {
        ...describe(selected),
        metrics,
        fontLoaded,
        tokens: tokens.filter((name) => !privateName(name)),
        candidates: candidates.filter((name) => !privateName(name)),
      };
    }
    return result;
  }
  return { side, mount, frame, doc, snapshot };
}
