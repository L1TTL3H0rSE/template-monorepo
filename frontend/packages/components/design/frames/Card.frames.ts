import type { FrameGroup } from "@starter/design-catalog/model";

const states = {
  elevated: "С тенью",
  outlined: "С границей",
  "with-footer": "С подвалом",
  "with-action": "С действием",
};

export default {
  source: "../../src/components/Card.vue",
  group: "components/card",
  section: "components",
  title: "Карточка",
  description: "Контент, подвал и действие внутри карточки.",
  order: 2,
  width: 620,
  height: 360,
  states,
  artifacts: {},
  artifactScenarios: {
    file: "design-system/frames/card.html",
    states: Object.keys(states),
  },
  primitive: "Card",
} satisfies FrameGroup;
