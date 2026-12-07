import type { FrameGroup } from "@starter/design-catalog/model";

const states = {
  default: "Обычное",
  "with-hint": "С подсказкой",
  "with-error": "С ошибкой",
  required: "Обязательное",
  disabled: "Недоступно",
  sizes: "Размеры",
};

export default {
  source: "../../src/components/TextField.vue",
  group: "components/text-field",
  section: "components",
  title: "Текстовое поле",
  description: "Ввод, подсказки и ошибки валидации.",
  order: 1,
  width: 620,
  height: 360,
  states,
  artifactScenarios: {
    file: "design-system/frames/text-field.html",
    states: Object.keys(states),
  },
  primitive: "TextField",
} satisfies FrameGroup;
