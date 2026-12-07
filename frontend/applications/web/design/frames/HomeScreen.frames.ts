import type { FrameGroup } from "@starter/design-catalog/model";

import scenarios from "../../opendesign/prototypes/home/scenarios.json" with { type: "json" };

export default {
  source: "../../screens/home/HomeScreen.vue",
  group: "screens/home",
  section: "screens",
  title: "Главная",
  description: "Стартовая страница и навигация приложения.",
  order: 2,
  width: 1000,
  height: 630,
  states: scenarios.home,
  artifactScenarios: {
    file: "prototypes/home/index.html",
    states: Object.keys(scenarios.home),
  },
  activeRoute: "/",
  routes: {
    "/": {
      state: "default",
    },
  },
} satisfies FrameGroup;
