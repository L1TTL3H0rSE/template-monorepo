import { isArtifactHtmlPath } from "./urls.ts";

export interface ArtifactTarget {
  id: string;
  label: string;
  entry: string;
  query?: Record<string, string>;
  hash?: string;
  fixtures?: Record<string, string>;
  resources?: string[];
  ready?: string;
  clock?: string;
  timeoutMs?: number;
  version?: string;
}
export function checkTarget(target: ArtifactTarget) {
  const local = (path: string) =>
    typeof path === "string" &&
    /^(?:prototypes|design-system)\//u.test(path) &&
    path
      .split("/")
      .every((p) => !!p && !p.startsWith(".") && !/[:\\%?#\p{Cc}]/u.test(p));
  const scalar = (text: string) =>
    typeof text === "string" &&
    text.length <= 512 &&
    !/[\p{Cc}\\]|^[\s]*(?:[a-z][\w+.-]*:|\/\/)/iu.test(text);
  if (
    !/^[a-z][\w-]*$/iu.test(target.id) ||
    !target.label?.trim() ||
    !local(target.entry) ||
    !isArtifactHtmlPath(target.entry) ||
    (target.resources ?? []).some((path) => !local(path)) ||
    [target.query, target.fixtures].some((values) =>
      Object.entries(values ?? {}).some(
        ([key, value]) =>
          !scalar(key) ||
          !scalar(value) ||
          ["__proto__", "constructor", "prototype"].includes(key),
      ),
    ) ||
    (target.hash !== undefined && !scalar(target.hash)) ||
    (target.clock !== undefined &&
      (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u.test(target.clock) ||
        !Number.isFinite(Date.parse(target.clock)))) ||
    (target.timeoutMs !== undefined &&
      (!Number.isSafeInteger(target.timeoutMs) ||
        target.timeoutMs < 100 ||
        target.timeoutMs > 30000)) ||
    (target.ready !== undefined && !/^[\w-]+$/u.test(target.ready))
  ) {
    throw new Error(
      "Проверьте параметры HTML-варианта " + target.id + " · " + target.entry,
    );
  }
}
export function targetHref(target: ArtifactTarget, fixture?: string) {
  checkTarget(target);
  const params = new URLSearchParams(target.query);
  if (fixture && target.fixtures) {
    if (!Object.hasOwn(target.fixtures, fixture)) {
      return;
    }
    params.set("fixture", target.fixtures[fixture]!);
  }
  return (
    target.entry +
    (params.size ? "?" + params.toString() : "") +
    (target.hash ? "#" + encodeURIComponent(target.hash) : "")
  );
}
export function targetFiles(targets?: Record<string, ArtifactTarget[]>) {
  return Object.values(targets ?? {}).flatMap((group) =>
    group.flatMap((t) => [t.entry, ...(t.resources ?? [])]),
  );
}
