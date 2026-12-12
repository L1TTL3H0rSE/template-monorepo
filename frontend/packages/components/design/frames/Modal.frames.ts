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
  scenarios: {
    default: [
      {
        id: "escape",
        htmlReplay: true,
        title: "Закрыть по Escape и вернуть фокус",
        steps: [
          { action: "click", role: "button", name: "Отмена" },
          { action: "click", role: "button", name: "Открыть" },
          { action: "visible", role: "dialog", name: "Удалить персонажа?" },
          { action: "press", role: "button", name: "Закрыть", value: "Escape" },
          { action: "hidden", role: "dialog", name: "Удалить персонажа?" },
          { action: "focused", role: "button", name: "Открыть" },
        ],
      },
    ],
  },
  artifacts: {},
  artifactScenarios: {
    file: "design-system/frames/modal.html",
    states: Object.keys(states),
  },
  primitive: "Modal",
} satisfies FrameGroup;
