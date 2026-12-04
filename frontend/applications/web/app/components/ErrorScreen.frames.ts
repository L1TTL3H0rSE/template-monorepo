import type { FrameGroup } from "@starter/design-catalog/model";

// eslint-disable-next-line workspace/boundaries -- Список сценариев хранится с артефактом и нужен только витрине.
import scenarios from "../../../../opendesign/prototypes/home/scenarios.json" with { type: "json" };

export default {
  group: "screens/error",
  section: "screens",
  title: "Страница ошибки",
  description: "Ответ приложения на ошибку запроса.",
  order: 3,
  width: 900,
  height: 550,
  states: scenarios.error,
  artifactScenarios: {
    file: "prototypes/home/error.html",
    states: Object.keys(scenarios.error),
  },
} satisfies FrameGroup;
