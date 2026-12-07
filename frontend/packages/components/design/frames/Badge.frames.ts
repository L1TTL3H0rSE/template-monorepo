import type { FrameGroup } from "@starter/design-catalog/model";

const states = {
  tones: "Тоны",
  subtle: "Приглушённые",
};

export default {
  source: "../../src/components/Badge.vue",
  group: "components/badge",
  section: "components",
  title: "Метка",
  description: "Цветовые варианты статуса.",
  order: 5,
  width: 620,
  height: 360,
  states,
  artifacts: {},
  artifactScenarios: {
    file: "design-system/frames/badge.html",
    states: Object.keys(states),
  },
  primitive: "Badge",
} satisfies FrameGroup;
