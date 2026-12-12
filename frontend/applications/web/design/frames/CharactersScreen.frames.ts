import type { FrameGroup } from "@starter/design-catalog/model";

import {
  characterListStates,
  listLabels,
  dialogLabels,
} from "../../opendesign/prototypes/characters/v2/scenarios.ts";

export default {
  fixtureSource: "../fixtures/characterPage.ts",
  source: "../../screens/characters/CharactersScreen.vue",
  group: "screens/characters",
  section: "screens",
  title: "Персонажи",
  description:
    "Поиск, страницы списка, создание и удаление персонажа. Каждое состояние доступно в HTML и Vue.",
  order: 0,
  width: 1000,
  height: 630,
  states: Object.fromEntries(
    Object.entries(characterListStates).map(([id, { list, dialog }]) => [
      id,
      dialog === "closed"
        ? listLabels[list]
        : listLabels[list] + " · " + dialogLabels[dialog],
    ]),
  ),
  keys: Object.fromEntries(
    Object.entries(characterListStates).map(([id, { list, dialog }]) => [
      id,
      list + "/" + dialog,
    ]),
  ),
  scenarios: {
    list: [
      {
        id: "create-cancel",
        title: "Открыть создание персонажа и отменить",
        htmlReplay: true,
        steps: [
          { action: "click", element: "create-character" },
          {
            action: "visible",
            role: "dialog",
            name: "Новый персонаж",
            htmlFrame: "screens/characters/list-create",
          },
          { action: "click", role: "button", name: "Отмена" },
          {
            action: "hidden",
            role: "dialog",
            name: "Новый персонаж",
            htmlFrame: "screens/characters/list",
          },
          { action: "focused", element: "create-character" },
        ],
      },
    ],
  },
  artifactScenarios: {
    file: "prototypes/characters/v2/index.html",
    states: Object.keys(characterListStates),
  },
  legacyArtifacts: {
    "empty-invalid": "prototypes/characters/v1/empty-invalid.html",
  },
  activeRoute: "/characters",
  artifactFixturePrefix: "characters:",
  routes: { "/characters": { state: "list" } },
  controls: [
    {
      label: "Список",
      options: Object.entries(listLabels).map(([id, label]) => ({ id, label })),
    },
    {
      label: "Диалог",
      options: Object.entries(dialogLabels).map(([id, label]) => ({
        id,
        label,
      })),
    },
  ],
} satisfies FrameGroup;
