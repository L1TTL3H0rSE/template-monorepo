import { characterFrame } from "../utils/designFrames";
import { exampleCharacters } from "./mock/characters";

import type {
  CharacterCardData,
  CharacterProfileData,
  RemovalState,
} from "#screens/characters/model";

export function characterFixtureId(character: CharacterProfileData) {
  return exampleCharacters.find(
    (example) =>
      example.id === character.id &&
      example.name === character.name &&
      example.status === character.status &&
      example.createdAt.getTime() === character.createdAt.getTime(),
  )?.id;
}

// В адрес попадают только идентификаторы известных макету записей.
export function characterPageFixture(
  page: number,
  totalPages: number,
  items: CharacterCardData[],
  removals: Record<string, RemovalState | undefined>,
) {
  if (totalPages <= 1 && !items.some(({ id }) => removals[id])) {
    return;
  }
  const rows = new URLSearchParams({
    page: String(page),
    pages: String(Math.max(1, totalPages)),
  });
  for (const { id, name, status } of items) {
    if (
      !exampleCharacters.some(
        (c) => c.id === id && c.name === name && c.status === status,
      )
    ) {
      return "custom";
    }
    const removal = removals[id];
    rows.append(
      "row",
      removal ? id + ("pending" in removal ? ":pending" : ":error") : id,
    );
  }
  return "characters:" + rows;
}

interface CharacterListState {
  items: CharacterCardData[];
  removals: Record<string, RemovalState | undefined>;
  pending: boolean;
  error?: string | null;
  search: string;
  page: number;
  totalPages: number;
  open: boolean;
  saving: boolean;
  name: string;
  nameError?: string;
  createError?: string;
}

function listState(state: CharacterListState) {
  if (state.pending) {
    return "loading";
  }
  if (state.error) {
    return "error";
  }
  for (const { id } of state.items) {
    const removal = state.removals[id];
    if (removal) {
      return "pending" in removal ? "removing" : "remove-error";
    }
  }
  if (state.totalPages > 1) {
    if (state.page === 1) {
      return "paginated";
    }
    return state.page === state.totalPages
      ? "paginated-last"
      : "paginated-middle";
  }
  if (state.search.trim().length >= 2) {
    return state.items.length ? "search-results" : "no-results";
  }
  return state.items.length ? "list" : "empty";
}

function dialogState(state: CharacterListState) {
  if (!state.open) {
    return "closed";
  }
  if (state.saving) {
    return "saving";
  }
  if (state.nameError) {
    return state.name.trim().length > 60 ? "invalid-long" : "invalid";
  }
  return state.createError ? "create-failed" : "create";
}

export function characterListDesign(state: CharacterListState) {
  return {
    screen: characterFrame(listState(state), dialogState(state)),
    fixture: characterPageFixture(
      state.page,
      state.totalPages,
      state.items,
      state.removals,
    ),
  };
}
