import type { AuditResult, AuditSelection } from "./accessibility.mts";

export const auditResource = "__design_audit__";
export const auditHeader = "x-opendesign-audit";

export async function requestDesignAudit(
  base: string | URL,
  { id, side, device, fixture, scenario, through, variant }: AuditSelection,
  signal?: AbortSignal,
) {
  const url = new URL(auditResource, base);
  url.search = new URLSearchParams({ id, side, device }).toString();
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
  return (await response.json()) as AuditResult;
}
