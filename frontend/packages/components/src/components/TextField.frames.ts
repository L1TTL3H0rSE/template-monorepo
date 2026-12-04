import type { FrameGroup } from "@starter/design-catalog/model";

export default {
  group: "components/text-field",
  section: "components",
  title: "Текстовое поле",
  description: "Ввод, подсказки и ошибки валидации.",
  order: 1,
  width: 620,
  height: 360,
  states: {
    default: "Обычное",
    "with-hint": "С подсказкой",
    "with-error": "С ошибкой",
    required: "Обязательное",
    disabled: "Недоступно",
    sizes: "Размеры",
  },
  primitive: "TextField",
} satisfies FrameGroup;
