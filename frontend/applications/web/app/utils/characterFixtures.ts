import type { Character } from "../contracts/character";

export const exampleCharacters: Character[] = [
  {
    id: "11111111-1111-1111-1111-111111111111",
    name: "Эйра Полуночная",
    status: "published",
    createdAt: new Date("2026-03-02T10:00:00Z"),
  },
  {
    id: "22222222-2222-2222-2222-222222222222",
    name: "Каспиан Верт",
    status: "draft",
    createdAt: new Date("2026-04-17T08:30:00Z"),
  },
  {
    id: "33333333-3333-3333-3333-333333333333",
    name: "Морвен из Пепельной Гряды",
    status: "archived",
    createdAt: new Date("2026-01-09T19:45:00Z"),
  },
];

export function characterFixtureId(character: Character) {
  return exampleCharacters.find(
    (example) =>
      example.id === character.id &&
      example.name === character.name &&
      example.status === character.status &&
      example.createdAt.getTime() === character.createdAt.getTime(),
  )?.id;
}

type Card = Pick<Character, "id" | "name" | "status">;
type Removal = { pending: true } | { error: string };

// В адрес попадают только идентификаторы известных макету записей.
export function characterPageFixture(
  page: number,
  totalPages: number,
  items: Card[],
  removals: Record<string, Removal | undefined>,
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
  const items: Character[] = [];
  const removals: Record<string, Removal> = {};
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
        error: "Не удалось удалить персонажа. Попробуйте ещё раз.",
      };
    }
  }
  return { page, pages, items, removals };
}
