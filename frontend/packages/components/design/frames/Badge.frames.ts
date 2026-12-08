import { defineFrames } from "@starter/design-catalog/model";

import type Badge from "../../src/components/Badge.vue";

const states = {
  tones: { title: "Тоны", gallery: { prop: "tone", labelProp: "label" } },
  subtle: {
    title: "Приглушённые",
    gallery: { prop: "tone", labelProp: "label" },
    props: { subtle: true },
  },
} as const;

export default defineFrames<InstanceType<typeof Badge>["$props"]>()({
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
});
