import { h } from "vue";

type Mapping = {
  label: string;
  kind: "component" | "action";
  create: () => unknown;
  source: string;
};
export type PlaygroundBindings = {
  props?: Record<string, readonly ("search" | "complete" | "reject")[]>;
  slots?: Record<string, "search">;
};

const searchIcon = () => h("span", { "aria-hidden": "true" }, "⌕");
export const searchSlot = "@icon/search";
export function playgroundSlotIcon(
  bindings: PlaygroundBindings | undefined,
  slot: string,
  value: string,
) {
  if (bindings?.slots?.[slot] === "search" && value === searchSlot) {
    return searchIcon;
  }
}

const search: Mapping = {
  label: "Поиск",
  kind: "component",
  create: () => searchIcon,
  source: '() => h("span", { "aria-hidden": "true" }, "⌕")',
};

const actions: Record<string, Mapping> = {
  complete: {
    label: "Успех через 300 мс",
    kind: "action",
    create: () => () =>
      new Promise((resolve) => setTimeout(() => resolve("Готово"), 300)),
    source:
      '() => new Promise((resolve) => setTimeout(() => resolve("Готово"), 300))',
  },
  reject: {
    label: "Ошибка через 300 мс",
    kind: "action",
    create: () => () =>
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("Демонстрационная ошибка")), 300),
      ),
    source:
      '() => new Promise((_, reject) => setTimeout(() => reject(new Error("Демонстрационная ошибка")), 300))',
  },
};

const mappings: Record<string, Mapping> = { search, ...actions };

export function playgroundMappings(
  bindings: PlaygroundBindings | undefined,
  property: string,
) {
  const keys = bindings?.props?.[property];
  if (Array.isArray(keys)) {
    const options = keys.filter((key) => Object.hasOwn(mappings, key));
    if (options.length) {
      return Object.fromEntries(options.map((key) => [key, mappings[key]!]));
    }
  }
}

export function playgroundMapping(
  bindings: PlaygroundBindings | undefined,
  property: string,
  key: unknown,
) {
  const mapping = playgroundMappings(bindings, property);
  if (mapping && typeof key === "string" && Object.hasOwn(mapping, key)) {
    return mapping[key];
  }
}
