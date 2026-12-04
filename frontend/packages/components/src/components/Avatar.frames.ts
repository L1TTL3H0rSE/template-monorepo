import type { FrameGroup } from "@starter/design-catalog/model";

export default {
  group: "components/avatar",
  section: "components",
  title: "Аватар",
  description: "Инициалы, форма и размеры аватара.",
  order: 4,
  width: 620,
  height: 360,
  states: {
    initials: "Инициалы",
    sizes: "Размеры",
    square: "Квадрат",
    "broken-image": "Ошибка изображения",
  },
  artifacts: {},
  primitive: "Avatar",
} satisfies FrameGroup;
