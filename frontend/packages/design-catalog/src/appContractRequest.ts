import type { ComponentContract, Values } from "./playground.ts";

export const appContractResource = "__design_app_contract";

export function appContractUrl(base: string, frame: string) {
  const url = new URL(appContractResource, base);
  url.searchParams.set("frame", frame);
  return url;
}

export async function fetchAppContract(
  base: string,
  frame: string,
  signal?: AbortSignal,
) {
  const response = await fetch(appContractUrl(base, frame), {
    signal,
    cache: "no-store",
    redirect: "error",
  });
  if (response.status === 204 || response.status === 404) {
    return;
  }
  if (!response.ok) {
    throw new Error("Не удалось прочитать контракт Vue-компонента.");
  }
  return (await response.json()) as ComponentContract;
}

export function missingAppProps(
  contract: ComponentContract,
  values: Values | Record<string, unknown>,
) {
  return contract.props
    .filter(
      ({ name, required, default: value }) =>
        required && value === undefined && !Object.hasOwn(values, name),
    )
    .map(({ name }) => name);
}
