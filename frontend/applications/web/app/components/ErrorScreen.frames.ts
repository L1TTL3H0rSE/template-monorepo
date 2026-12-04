import type { FrameGroup } from "@starter/design-catalog/model";

export default {
  group: "screens/error",
  section: "screens",
  title: "Страница ошибки",
  description: "Ответ приложения на ошибку запроса.",
  order: 3,
  width: 900,
  height: 550,
  states: {
    "404": "Страница не найдена",
    "500": "Ошибка сервера",
  },
  artifacts: {},
} satisfies FrameGroup;
