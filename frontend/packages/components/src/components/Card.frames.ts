import type { FrameGroup } from "@starter/design-catalog/model";

export default {
  group: "components/card",
  section: "components",
  title: "Карточка",
  description: "Контент, подвал и действие внутри карточки.",
  order: 2,
  width: 620,
  height: 360,
  states: {
    elevated: "С тенью",
    outlined: "С границей",
    "with-footer": "С подвалом",
    "with-action": "С действием",
  },
  artifacts: {},
  primitive: "Card",
} satisfies FrameGroup;
