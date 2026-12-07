import { registeredRoutes } from "@starter/design-catalog/model";
import { expect, it } from "vitest";

import {
  characterFixtureId,
  characterListDesign,
} from "../../app/adapters/characterDesign";
import { exampleCharacters } from "../../app/adapters/mock/characters";
import { descriptors } from "../../design/catalog";
import { readCharacterPage } from "../../design/fixtures/characterPage";
import { characterListStates } from "../../opendesign/prototypes/characters/v2/scenarios.ts";
const routes = registeredRoutes(descriptors);
const resolveFrameRoute = (route: string) => routes.get(route);

it("открывает список и профиль нужного персонажа", () => {
  expect(resolveFrameRoute("/characters")).toEqual({
    frame: "screens/characters/list",
  });
  for (const { id } of exampleCharacters) {
    expect(resolveFrameRoute(`/characters/${id}`)).toEqual({
      frame: "screens/character-profile/view",
      fixture: id,
    });
  }
});

it("оставляет неизвестный маршрут без фрейма", () => {
  expect(resolveFrameRoute("/characters/unknown")).toBeUndefined();
  expect(resolveFrameRoute("/settings")).toBeUndefined();
});

it("сохраняет ID только для совпадающих данных публичной фикстуры", () => {
  const character = exampleCharacters[0]!;
  expect(characterFixtureId(character)).toBe(character.id);
  expect(
    characterFixtureId({ ...character, name: "Изменённое имя" }),
  ).toBeUndefined();
  expect(
    characterFixtureId({ ...character, id: "другая запись" }),
  ).toBeUndefined();
});

it.each(["pending", "error"] as const)(
  "передаёт в витрину состояние удаления %s на второй странице",
  (action) => {
    const character = exampleCharacters[1]!;
    const removal =
      action === "pending"
        ? { pending: true as const }
        : { error: "Внутренние данные запроса" };
    const design = characterListDesign({
      items: [character],
      removals: { [character.id]: removal },
      pending: false,
      search: "",
      page: 2,
      totalPages: 3,
      open: false,
      saving: false,
      name: "",
    });
    const scenario = action === "pending" ? "removing" : "remove-error";
    expect(characterListStates[scenario]).toEqual({
      list: scenario,
      dialog: "closed",
    });
    expect(design.screen).toBe("screens/characters/" + scenario);
    expect(design.fixture).toMatch(/^characters:/u);
    expect(design.fixture).not.toContain("Внутренние");
    expect(readCharacterPage(design.fixture)).toMatchObject({
      page: 2,
      pages: 3,
      items: [character],
      removals: {
        [character.id]:
          action === "pending"
            ? { pending: true }
            : { error: "Не удалось удалить персонажа. Попробуйте ещё раз." },
      },
    });
  },
);
