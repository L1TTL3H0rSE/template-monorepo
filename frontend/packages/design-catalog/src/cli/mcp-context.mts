import type { CatalogState } from "../catalog/states.ts";
import { frameId } from "../model.ts";
import { playgroundModels, type ComponentContract } from "../playground.ts";

export type ContextRequest = {
  goal: string;
  frame?: string;
  primitives?: string[];
};

type Link = {
  id: string;
  stableId?: string;
  title: string;
  kind: string;
  url?: string;
  statuses?: string[];
};

export function compactContract(contract: ComponentContract) {
  return {
    name: contract.name,
    required: contract.props.filter((p) => p.required).map((p) => p.name),
    models: [...playgroundModels(contract).keys()],
    events: contract.events?.map((e) => e.name),
    slots: contract.slots.map((s) => s.name),
    choices: Object.fromEntries(
      contract.props
        .flatMap((prop) =>
          prop.control?.kind === "enum"
            ? [[prop.name, prop.control.options.slice(0, 8)]]
            : [],
        )
        .slice(0, 4),
    ),
  };
}

function words(value: string) {
  return value
    .replace(/([a-z])([A-Z])/gu, "$1 $2")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= 3);
}

// Подсказка по лексике никогда не считается найденным примитивом.
const suggestions: [RegExp, string[]][] = [
  [
    /поиск|фильтр|search|filter/u,
    ["search", "filter", "text-field", "input", "поиск", "фильтр"],
  ],
  [/ошибк|отказ|error|fail/u, ["error", "danger", "invalid", "ошибк"]],
  [/загруз|loading/u, ["loading", "pending", "загруз"]],
  [/таблиц|table/u, ["таблиц", "table", "grid", "list"]],
  [/диалог|окно|модал|popup|modal/u, ["modal", "dialog", "диалог"]],
];

export function designContext(
  request: ContextRequest,
  links: Link[],
  states: CatalogState[],
  contracts: ComponentContract[],
) {
  const goal = request.goal.toLowerCase();
  const sought = new Set(request.primitives ?? []);
  if (/таблиц|\btable\b/u.test(goal)) {
    sought.add("Table");
  }
  const keywords = [
    ...new Set([
      ...words(request.goal),
      ...suggestions.flatMap(([test, terms]) => (test.test(goal) ? terms : [])),
    ]),
  ];
  const focus = request.frame
    ? links.find((e) => e.id === request.frame || e.stableId === request.frame)
    : undefined;
  if (request.frame && !focus) {
    throw new Error("Выбранное состояние отсутствует в этой витрине.");
  }
  const groups = new Map(states.map((s) => [s.item.group, s.item]));
  const focusedItem =
    focus && states.find((s) => (frameId(s.file) ?? s.file) === focus.id)?.item;
  const names = new Set(contracts.map((c) => c.name.toLowerCase()));
  const candidates = links
    .flatMap((entry) => {
      if (entry.statuses?.includes("draft") && entry !== focus) {
        return [];
      }
      const item = groups.get(entry.id);
      const name = item?.primitive;
      const contract = name
        ? contracts.find((c) => c.name === name)
        : undefined;
      const exact =
        entry === focus ||
        entry.id === focusedItem?.group ||
        !!(
          name &&
          [...sought].some((s) => s.toLowerCase() === name.toLowerCase())
        ) ||
        [entry.id, entry.title, name].some(
          (s) => s && s.length >= 3 && goal.includes(s.toLowerCase()),
        );
      const text = [entry.id, entry.title, name].join(" ").toLowerCase();
      const score = keywords.reduce(
        (sum, key) => sum + (text.includes(key) ? 1 : 0),
        0,
      );
      if (!score && !exact) {
        return [];
      }
      return [{ entry, score, exact, contract }];
    })
    .sort((a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score);
  const select = (kinds: string[], limit: number) => {
    const picked = new Set<string>();
    return candidates.flatMap(({ entry, exact, contract }) => {
      if (!kinds.includes(entry.kind) || picked.size >= limit) {
        return [];
      }
      // Несколько осей одного экрана не должны вытеснять остальные примеры.
      const key =
        entry.kind === "state" && !exact
          ? entry.id.split("/").slice(0, 2).join("/") +
            "/" +
            entry.title.split(" · ")[0]
          : entry.id;
      if (picked.has(key)) {
        return [];
      }
      picked.add(key);
      return [
        {
          id: entry.id,
          title: entry.title,
          url: entry.url,
          match: exact ? "exact" : "suggested",
          contract: contract && compactContract(contract),
        },
      ];
    });
  };
  return {
    focus: focus && {
      id: focus.id,
      stableId: focus.stableId,
      title: focus.title,
      owner: focusedItem?.title,
      url: focus.url,
    },
    components: select(["component"], 5),
    examples: select(["state", "screen", "prototype"], 6),
    tokens: select(["token"], 4),
    missingPrimitives: [...sought].filter(
      (name) => !names.has(name.toLowerCase()),
    ),
    details: "get_design",
  };
}
