import { defineFrames } from "@starter/design-catalog/model";

import type Button from "../../src/components/Button.vue";

const states = {
  primary: { title: "Основная" },
  sizes: {
    title: "Размеры",
    gallery: {
      prop: "size",
      labelProp: "label",
      order: ["small", "medium", "large"],
    },
  },
  variants: {
    title: "Варианты",
    gallery: {
      prop: "variant",
      labelProp: "label",
      order: ["default", "outlined", "text", "icon"],
    },
  },
  colors: {
    title: "Цвета",
    gallery: {
      prop: "color",
      labelProp: "label",
      order: ["primary", "secondary", "success", "warning", "error", "info"],
    },
  },
  disabled: { title: "Недоступна", props: { disabled: true } },
  loading: { title: "Загрузка", props: { loading: true } },
  links: {
    title: "Ссылки",
    renderer: "author",
    playgroundInstance: "navigation",
    props: { to: "/characters", label: "Персонажи" },
  },
  "async-click": { title: "Сохранение по нажатию", renderer: "author" },
} as const;

export default defineFrames<InstanceType<typeof Button>["$props"]>()({
  source: "../../src/components/Button.vue",
  group: "components/button",
  section: "components",
  title: "Кнопка",
  description: "Размеры, варианты, ссылки и поведение кнопки при сохранении.",
  order: 0,
  width: 620,
  height: 360,
  defaults: { label: "Действие" },
  states,
  artifacts: {
    links: "design-system/links.html",
  },
  artifactScenarios: {
    file: "design-system/frames/button.html",
    states: Object.keys(states).filter((id) => id !== "links"),
  },
  primitive: "Button",
});
