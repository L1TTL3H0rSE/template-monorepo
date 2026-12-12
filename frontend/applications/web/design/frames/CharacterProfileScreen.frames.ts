import type { FrameGroup } from "@starter/design-catalog/model";

import { exampleCharacters } from "../../app/adapters/mock/characters.ts";
import type { ProfileState } from "../../app/utils/designFrames.ts";
import fixtures from "../../fixtures/characters.json" with { type: "json" };
import profileLabels from "../../opendesign/prototypes/profile/v2/scenarios.json" with { type: "json" };

const states: Record<ProfileState, string> = profileLabels;
const field = { role: "textbox", name: "Имя персонажа" } as const;
const edit = { role: "button", name: "Переименовать" } as const;
const save = { role: "button", name: "Сохранить" } as const;
const corrected = "Лада Озёрная";

export default {
  fixtureSource: "../fixtures/profileEditor.ts",
  source: "../../screens/characters/CharacterProfileScreen.vue",
  group: "screens/character-profile",
  section: "screens",
  title: "Профиль персонажа",
  description: "Просмотр профиля и переименование персонажа на странице.",
  order: 1,
  width: 900,
  height: 580,
  states,
  scenarios: {
    view: [
      {
        id: "rename-corrected",
        title: "Заменить занятое имя и сохранить профиль",
        htmlReplay: true,
        timeline: [
          { step: 0, atMs: 0, title: "Профиль" },
          { step: 2, atMs: 0, title: "Фокус в поле имени" },
          { step: 4, atMs: 100, title: "Проверка имени" },
          { step: 4, atMs: 250, title: "Имя занято" },
          { step: 7, atMs: 0, title: "Имя исправлено" },
          { step: 8, atMs: 100, title: "Повторная отправка" },
          { step: 8, atMs: 250, title: "Профиль сохранён" },
          { step: 10, atMs: 0, title: "Фокус вернулся на кнопку" },
        ],
        steps: [
          { action: "click", ...edit },
          {
            action: "focused",
            ...field,
            htmlFrame: "screens/character-profile/edit",
          },
          { action: "fill", ...field, value: fixtures.renameConflict.input },
          { action: "click", ...save },
          {
            action: "text",
            role: "alert",
            name: "",
            value: fixtures.renameConflict.message,
            htmlFrame: "screens/character-profile/name-taken",
          },
          { action: "focused", ...field },
          { action: "fill", ...field, value: corrected },
          { action: "click", ...save },
          { action: "visible", role: "heading", name: corrected },
          { action: "focused", ...edit },
        ],
      },
    ],
  },
  artifactScenarios: {
    file: "prototypes/profile/v2/index.html",
    states: Object.keys(states),
  },
  legacyArtifacts: Object.fromEntries(
    Object.keys(states).map((id) => [
      id,
      "prototypes/profile/v1/" + id + ".html",
    ]),
  ),
  routes: Object.fromEntries(
    exampleCharacters.map(({ id }) => [
      "/characters/" + id,
      { state: "view", fixture: id },
    ]),
  ),
  artifactFixture: exampleCharacters[0]!.id,
  artifactFixtures: exampleCharacters.map(({ id }) => id),
  artifactFixtureLabels: Object.fromEntries(
    exampleCharacters.map(({ id, name }) => [id, name]),
  ),
  activeRoute: "/characters",
} satisfies FrameGroup;
