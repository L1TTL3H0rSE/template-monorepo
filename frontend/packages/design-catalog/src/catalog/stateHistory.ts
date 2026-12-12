import { stableStateId, type CatalogState } from "./states.ts";
import { frameId } from "../model.ts";
import type { StateMigrations } from "../state-migrations.mts";

export function stateHistory(
  changes: StateMigrations | undefined,
  missing: string,
  states: CatalogState[],
  root: URL,
  hash: string,
) {
  const source = frameId(missing) ?? missing;
  const change = changes?.states?.[source];
  if (
    changes?.version !== 1 ||
    !/^[a-f0-9]{64}$/u.test(changes.previous) ||
    !change ||
    typeof change.reason !== "string" ||
    !Array.isArray(change.targets)
  ) {
    return;
  }
  const original = new URL("rev/" + changes.previous + "/index.html", root);
  const params = new URLSearchParams(hash.slice(1));
  params.set("frame", source);
  for (const key of ["reference", "report"]) {
    params.delete(key);
  }
  original.hash = params.toString();
  // Метки, треды и фикстуры относятся к прежней ревизии. Даже при единственном
  // варианте переходим на новый экран только по явному выбору пользователя.
  const targets = change.targets.flatMap((id) => {
    const state = states.find((entry) => stableStateId(entry) === id);
    return state
      ? [
          {
            id,
            label: state.item.title + " · " + state.title,
            href: "#frame=" + encodeURIComponent(id),
          },
        ]
      : [];
  });
  return { reason: change.reason, original: original.href, targets };
}
