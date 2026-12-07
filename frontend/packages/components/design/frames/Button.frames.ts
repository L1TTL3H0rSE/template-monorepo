import type { FrameGroup } from "@starter/design-catalog/model";

const states = {
  primary: "Основная",
  sizes: "Размеры",
  variants: "Варианты",
  colors: "Цвета",
  disabled: "Недоступна",
  loading: "Загрузка",
  links: "Ссылки",
  "async-click": "Сохранение по нажатию",
};

export default {
  source: "../../src/components/Button.vue",
  group: "components/button",
  section: "components",
  title: "Кнопка",
  description: "Размеры, варианты, ссылки и поведение кнопки при сохранении.",
  order: 0,
  width: 620,
  height: 360,
  states,
  artifacts: {
    links: "design-system/links.html",
  },
  artifactScenarios: {
    file: "design-system/frames/button.html",
    states: Object.keys(states).filter((id) => id !== "links"),
  },
  primitive: "Button",
} satisfies FrameGroup;
