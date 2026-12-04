import type { FrameGroup } from "@starter/design-catalog/model";

export default {
  group: "components/button",
  section: "components",
  title: "Кнопка",
  description: "Размеры, варианты, ссылки и поведение кнопки при сохранении.",
  order: 0,
  width: 620,
  height: 360,
  states: {
    primary: "Основная",
    sizes: "Размеры",
    variants: "Варианты",
    colors: "Цвета",
    disabled: "Недоступна",
    loading: "Загрузка",
    links: "Ссылки",
    "async-click": "Сохранение по нажатию",
  },
  artifacts: {
    links: "design-system/links.html",
  },
  primitive: "Button",
} satisfies FrameGroup;
