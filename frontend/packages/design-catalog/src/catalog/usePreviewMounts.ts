import { onScopeDispose, shallowRef, triggerRef, watch } from "vue";

import { inspectMount } from "./inspectPreview";
import type { LiveSession } from "../liveClient";

export type Side = LiveSession["side"];
type Mount = ReturnType<typeof inspectMount>;

export function usePreviewMounts(
  host: () => HTMLElement | null,
  invalidate: () => void,
) {
  const mounts = shallowRef<Partial<Record<Side, Mount>>>({});
  let paint = 0;
  function refresh() {
    if (!paint) {
      paint = requestAnimationFrame(() => {
        paint = 0;
        triggerRef(mounts);
      });
    }
  }
  const hot = () => {
    invalidate();
    refresh();
  };
  watch(
    host,
    (root, _, cleanup) => {
      if (!root) {
        return;
      }
      const lifetime = new AbortController();
      const active = new Map<HTMLIFrameElement, AbortController>();
      const navigating = new WeakSet<HTMLIFrameElement>();
      function detach(frame: HTMLIFrameElement) {
        active.get(frame)?.abort();
        active.delete(frame);
        for (const mount of Object.values(mounts.value)) {
          if (mount?.frame === frame) {
            invalidate();
            mounts.value = { ...mounts.value, [mount.side]: undefined };
          }
        }
      }
      function attach(frame: HTMLIFrameElement) {
        detach(frame);
        const side = frame.dataset.designNative
          ? "nuxt"
          : frame.dataset.feedbackSide;
        if (side !== "vue" && side !== "html" && side !== "nuxt") {
          return;
        }
        const doc = frame.contentDocument;
        if (
          !doc?.body ||
          doc.URL === "about:blank" ||
          doc.location.origin !== location.origin
        ) {
          return;
        }
        const controller = new AbortController();
        const { signal } = controller;
        active.set(frame, controller);
        mounts.value = {
          ...mounts.value,
          [side]: inspectMount(frame, doc, side, signal, refresh),
        };
        doc.defaultView?.addEventListener("resize", refresh, { signal });
        doc.defaultView?.addEventListener("scroll", refresh, {
          signal,
          capture: true,
        });
        doc.defaultView?.addEventListener("pagehide", () => detach(frame), {
          signal,
        });
        doc.fonts.addEventListener("loadingdone", refresh, { signal });
      }
      const refreshFrames = () => {
        for (const frame of active.keys()) {
          if (!root.contains(frame)) {
            detach(frame);
          }
        }
        for (const frame of root.querySelectorAll<HTMLIFrameElement>(
          "iframe[data-feedback-side], iframe[data-design-native]",
        )) {
          if (
            !navigating.has(frame) &&
            frame.contentDocument?.readyState === "complete" &&
            !active.has(frame)
          ) {
            attach(frame);
          }
        }
      };
      const changes = new MutationObserver((mutations) => {
        for (const change of mutations) {
          if (
            change.attributeName === "src" &&
            change.target instanceof HTMLIFrameElement
          ) {
            navigating.add(change.target);
            detach(change.target);
          }
        }
        refreshFrames();
      });
      changes.observe(root, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["src"],
      });
      root.addEventListener(
        "load",
        (event) => {
          if (event.target instanceof HTMLIFrameElement) {
            navigating.delete(event.target);
            attach(event.target);
          }
        },
        { capture: true, signal: lifetime.signal },
      );
      refreshFrames();
      cleanup(() => {
        lifetime.abort();
        changes.disconnect();
        for (const frame of active.keys()) {
          detach(frame);
        }
      });
    },
    { immediate: true },
  );
  import.meta.hot?.on("vite:beforeUpdate", hot);
  onScopeDispose(() => {
    import.meta.hot?.off("vite:beforeUpdate", hot);
    cancelAnimationFrame(paint);
  });
  return mounts;
}
