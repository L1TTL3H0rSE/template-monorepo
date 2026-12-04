import type { FrameGroup } from "@starter/design-catalog/model";

export default {
  group: "components/modal",
  section: "components",
  title: "Диалог",
  description: "Подтверждение действия и закрытие по клику на фон.",
  order: 3,
  width: 620,
  height: 360,
  states: {
    default: "Подтверждение",
    large: "Большое окно",
    "persistent-backdrop": "Клик по фону сохраняет окно",
  },
  artifacts: {},
  primitive: "Modal",
} satisfies FrameGroup;
