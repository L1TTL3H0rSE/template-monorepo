import type { FrameGroup } from "@starter/design-catalog/model";

export default {
  fixtureSource: "../fixtures/profileEditor.ts",
  source: "../../screens/characters/CharacterProfileScreen.vue",
  group: "components/text-field",
  section: "components",
  title: "Текстовое поле",
  description: "Ввод, подсказки и ошибки валидации.",
  order: 1,
  width: 620,
  height: 360,
  states: {
    search: "Поиск по имени",
    "profile-name": "Имя в профиле",
    "profile-name-short": "Короткое имя в профиле",
    "profile-name-long": "Длинное имя в профиле",
    "profile-name-taken": "Занятое имя в профиле",
  },
  legacyArtifacts: {
    "with-error": "prototypes/characters/v1/name-error.html",
  },
  artifacts: {
    "profile-name-taken": "prototypes/profile/v1/name-field-taken.html",
  },
  artifactScenarios: {
    file: "prototypes/characters/v2/character-fields.html",
    states: [
      "search",
      "profile-name",
      "profile-name-short",
      "profile-name-long",
    ],
  },
  primitive: "TextField",
  extend: true,
} satisfies FrameGroup;
