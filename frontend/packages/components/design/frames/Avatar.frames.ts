import type { FrameGroup } from "@starter/design-catalog/model";

const states = {
  initials: "Инициалы",
  sizes: "Размеры",
  square: "Квадрат",
  "broken-image": "Ошибка изображения",
};

export default {
  source: "../../src/components/Avatar.vue",
  group: "components/avatar",
  section: "components",
  title: "Аватар",
  description: "Инициалы, форма и размеры аватара.",
  order: 4,
  width: 620,
  height: 360,
  states,
  artifacts: {},
  artifactScenarios: {
    file: "design-system/frames/avatar.html",
    states: Object.keys(states),
  },
  primitive: "Avatar",
} satisfies FrameGroup;
