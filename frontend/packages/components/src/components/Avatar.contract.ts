import type { ComponentContract } from "./component-contract.ts";

export default {
  matrix: { mode: "shared" },
  example: { props: { name: "Эйра Полуночная" } },
  modifiers: { size: ["small", "medium", "large", "huge"], square: [true] },
  slots: {},
  tokens: [
    "radius-round",
    "radius-medium",
    "secondary-light-color",
    "text-secondary-color",
  ],
  behavior:
    "Используйте инициалы, если фотографии нет или она не загрузилась. Скрывайте декоративные инициалы от скринридера, если имя уже указано рядом.",
} satisfies ComponentContract;
