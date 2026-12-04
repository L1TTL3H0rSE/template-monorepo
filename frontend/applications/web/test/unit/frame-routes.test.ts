import { registeredRoutes } from "@starter/design-catalog/model";
import { expect, it } from "vitest";

import { exampleCharacters } from "../../app/adapters/mock/characters";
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
