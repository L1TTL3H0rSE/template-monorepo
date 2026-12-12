import { exampleCharacters } from "../../app/adapters/mock/characters";
import fixtures from "../../fixtures/characters.json";
import { characterListStates } from "../../opendesign/prototypes/characters/v2/scenarios.ts";
import type {
  CharacterProfileData,
  RemovalState,
} from "../../screens/characters/model";

const removalError = "Не удалось удалить персонажа. Попробуйте ещё раз.";

export function readCharacterPage(fixture?: string) {
  if (!fixture?.startsWith("characters:")) {
    return;
  }
  const query = new URLSearchParams(fixture.slice("characters:".length));
  const page = Number(query.get("page"));
  const pages = Number(query.get("pages"));
  if (
    !Number.isSafeInteger(page) ||
    !Number.isSafeInteger(pages) ||
    page < 1 ||
    page > pages
  ) {
    return;
  }
  const items: CharacterProfileData[] = [];
  const removals: Record<string, RemovalState> = {};
  for (const row of query.getAll("row")) {
    const [id, action, ...extra] = row.split(":");
    const item = exampleCharacters.find((c) => c.id === id);
    if (
      !item ||
      items.includes(item) ||
      extra.length ||
      (action !== undefined && action !== "pending" && action !== "error")
    ) {
      return;
    }
    items.push(item);
    if (action === "pending") {
      removals[item.id] = { pending: true };
    }
    if (action === "error") {
      removals[item.id] = {
        error: removalError,
      };
    }
  }
  return { page, pages, items, removals };
}

const dialogExamples: Record<
  string,
  { name: string; nameError?: string; createError?: string }
> = {
  invalid: { name: "", nameError: "Минимум 2 символа" },
  "invalid-long": { name: "А".repeat(61), nameError: "Максимум 60 символов" },
  "create-failed": {
    name: "Ива",
    createError: "Не удалось создать персонажа. Попробуйте ещё раз.",
  },
  saving: { name: "Ива" },
};

export function characterListFixture(state: string, fixture?: string) {
  const snapshot = readCharacterPage(fixture);
  const { list, dialog } = characterListStates[state]!;
  const removals = snapshot?.removals ?? {};
  if (!snapshot) {
    const firstId = exampleCharacters[0]!.id;
    if (list === "removing") {
      removals[firstId] = { pending: true };
    }
    if (list === "remove-error") {
      removals[firstId] = { error: removalError };
    }
  }
  const example = dialogExamples[dialog];
  return {
    snapshot,
    list,
    paginated: list.startsWith("paginated"),
    pageSize: snapshot
      ? Math.ceil(exampleCharacters.length / snapshot.pages)
      : list === "paginated-middle"
        ? 1
        : 2,
    records: ["empty", "error", "loading"].includes(list)
      ? []
      : [...exampleCharacters],
    removals,
    search:
      list === "search-results"
        ? fixtures.search
        : list === "no-results"
          ? "Нет совпадений"
          : "",
    pending: list === "loading",
    error: list === "error" ? "Не удалось загрузить персонажей" : null,
    open: dialog !== "closed",
    saving: dialog === "saving",
    name: example?.name ?? "",
    nameError: example?.nameError,
    createError: example?.createError ?? "",
  };
}
