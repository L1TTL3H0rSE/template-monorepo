import type { FrameGroup } from "@starter/design-catalog/model";

export default {
  group: "components/badge",
  section: "components",
  title: "Метка",
  description: "Цветовые варианты статуса.",
  order: 5,
  width: 620,
  height: 360,
  states: {
    tones: "Тоны",
    subtle: "Приглушённые",
  },
  artifacts: {},
  primitive: "Badge",
} satisfies FrameGroup;
