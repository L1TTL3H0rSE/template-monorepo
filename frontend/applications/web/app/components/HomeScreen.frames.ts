import type { FrameGroup } from "@starter/design-catalog/model";

// eslint-disable-next-line workspace/boundaries -- Список сценариев хранится с артефактом и нужен только витрине.
import scenarios from "../../../../opendesign/prototypes/home/scenarios.json" with { type: "json" };

export default {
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
