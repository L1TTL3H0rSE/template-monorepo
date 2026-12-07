import type { FrameGroup } from "@starter/design-catalog/model";

export default {
  source: "../../screens/characters/components/CharacterCard.vue",
  group: "components/card",
  section: "components",
  title: "Карточка",
  description: "Контент, подвал и действие внутри карточки.",
  order: 2,
  width: 620,
  height: 360,
  states: {
    character: "Карточка персонажа",
  },
  artifacts: { character: "prototypes/characters/v2/character-card.html" },
  primitive: "Card",
  extend: true,
} satisfies FrameGroup;
