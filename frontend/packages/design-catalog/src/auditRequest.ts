import type { AuditResult, AuditSelection } from "./accessibility.mts";

export const auditResource = "__design_audit__";
export const auditHeader = "x-opendesign-audit";

export async function requestDesignAudit(
  base: string | URL,
  { id, side, device, fixture }: AuditSelection,
  signal?: AbortSignal,
) {
  const url = new URL(auditResource, base);
  url.search = new URLSearchParams({ id, side, device }).toString();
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
