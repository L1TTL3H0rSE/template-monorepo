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
