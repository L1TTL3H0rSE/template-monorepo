import type { FrameGroup } from "@starter/design-catalog/model";

const states = {
  default: "Подтверждение",
  large: "Большое окно",
  "persistent-backdrop": "Клик по фону сохраняет окно",
};

export default {
  source: "../../src/components/Modal.vue",
  group: "components/modal",
  section: "components",
  title: "Диалог",
  description: "Подтверждение действия и закрытие по клику на фон.",
  order: 3,
  width: 620,
  height: 360,
  states,
  artifacts: {},
  artifactScenarios: {
    file: "design-system/frames/modal.html",
    states: Object.keys(states),
  },
  primitive: "Modal",
} satisfies FrameGroup;
