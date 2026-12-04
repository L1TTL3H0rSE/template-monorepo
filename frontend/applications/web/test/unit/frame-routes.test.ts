import { registeredRoutes } from "@starter/design-catalog/model";
import { expect, it } from "vitest";

import {
  characterFixtureId,
  exampleCharacters,
} from "../../app/utils/characterFixtures";
import { descriptors } from "../../design/catalog";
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
