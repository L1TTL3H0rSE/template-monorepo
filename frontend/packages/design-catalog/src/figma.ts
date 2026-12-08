export interface FigmaReference {
  file: string;
  node: string;
  revision: string;
  width: number;
  variant: string;
  snapshot?: string;
  checkedOn?: string;
  exception?: string;
  approval?: {
    owner: string;
    behaviorOwner?: string;
    date: string;
    source: "html" | "figma";
    reason: string;
  };
}

export function checkFigma(ref: FigmaReference) {
  if (
    !/^[\da-z]+$/iu.test(ref.file) ||
    !/^\d+:\d+$/u.test(ref.node) ||
    !/^[\w.-]+$/u.test(ref.revision) ||
    !ref.variant?.trim() ||
    !Number.isSafeInteger(ref.width) ||
    ref.width <= 0 ||
    ref.width > 8192 ||
    (ref.snapshot !== undefined &&
      !/^references\/(?:[\w-]+\/)*[\w-]+\.(?:png|webp|jpg)$/u.test(
        ref.snapshot,
      )) ||
    (ref.approval &&
      (!ref.approval.owner?.trim() ||
        !ref.approval.reason?.trim() ||
        (ref.approval.source === "html" &&
          !ref.approval.behaviorOwner?.trim()) ||
        !/^\d{4}-\d{2}-\d{2}$/u.test(ref.approval.date) ||
        !["html", "figma"].includes(ref.approval.source)))
  ) {
    throw new Error("Проверьте привязку Figma: " + ref.node);
  }
  return ref;
}
export function isSnapshotRevision(revision: string) {
  return /^snapshot-[a-f0-9]{64}$/u.test(revision);
}

export function figmaUrl(ref: FigmaReference) {
  checkFigma(ref);
  const url = new URL("https://www.figma.com/design/" + ref.file);
  url.searchParams.set("node-id", ref.node.replace(":", "-"));
  if (!isSnapshotRevision(ref.revision)) {
    url.searchParams.set("version-id", ref.revision);
  }
  return url.href;
}
