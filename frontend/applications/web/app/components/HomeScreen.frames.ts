import type { FrameGroup } from "@starter/design-catalog/model";

export default {
  group: "screens/home",
  section: "screens",
  title: "Главная",
  description: "Стартовая страница и навигация приложения.",
  order: 2,
  width: 1000,
  height: 630,
  states: {
    default: "Главная",
  },
  artifacts: {},
  activeRoute: "/",
  routes: {
    "/": {
      state: "default",
    },
  },
} satisfies FrameGroup;
