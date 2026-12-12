import type { AuditResult, AuditSelection } from "./accessibility.mts";
import type { TimelineResult } from "./timeline.mts";

export const auditResource = "__design_audit__";
export const auditHeader = "x-opendesign-audit";

type RequestedSelection = Omit<AuditSelection, "device"> & { device?: string };

export function requestDesignAudit(
  base: string | URL,
  selection: RequestedSelection,
  signal?: AbortSignal,
) {
  return request<AuditResult>(base, selection, false, signal);
}

export function requestDesignTimeline(
  base: string | URL,
  selection: Omit<AuditSelection, "side" | "through"> & { scenario: string },
  signal?: AbortSignal,
) {
  return request<TimelineResult>(
    base,
    { ...selection, side: "vue" },
    true,
    signal,
  );
}

async function request<T>(
  base: string | URL,
  {
    id,
    side,
    device,
    profile,
    fixture,
    scenario,
    through,
    variant,
    element,
  }: RequestedSelection,
  timeline: boolean,
  signal?: AbortSignal,
) {
  const url = new URL(auditResource, base);
  url.search = new URLSearchParams({ id, side }).toString();
  if (device || !profile) {
    url.searchParams.set("device", device ?? "desktop");
  }
  if (profile) {
    url.searchParams.set("profile", profile);
  }
  if (element) {
    url.searchParams.set("element", element);
  }
  if (timeline) {
    url.searchParams.set("timeline", "1");
  }
  if (scenario) {
    url.searchParams.set("scenario", scenario);
  }
  if (variant) {
    url.searchParams.set("variant", variant);
  }
  if (through !== undefined) {
    url.searchParams.set("through", String(through));
  }
  if (fixture) {
    url.searchParams.set("fixture", fixture);
  }
  const response = await fetch(url, {
    method: "POST",
    headers: { [auditHeader]: "1" },
    redirect: "error",
    signal,
  });
  if (!response.ok) {
    const data = (await response.json()) as { error?: string };
    throw new Error(data.error ?? "Проверка доступности недоступна.");
  }
  return (await response.json()) as T;
}
