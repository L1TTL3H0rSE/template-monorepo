import type { ComponentContract } from "./component-contract.ts";

export default {
  matrix: { mode: "shared" },
  example: {
    props: { title: "Карточка персонажа" },
    slots: { default: "Персонаж опубликован." },
  },
  modifiers: {
    variant: ["elevated", "outlined", "flat"],
    padding: ["none", "compact", "regular"],
  },
  slots: {
    default: "Основное содержимое",
    header: "Заголовок и контекст",
    footer: "Действия по карточке",
  },
  tokens: [
    "radius-large",
    "background-light-color",
    "divider-default-color",
    "spacing-06",
  ],
  behavior:
    "Текст, действие и ссылка остаются самостоятельными элементами. Для значимой карточки можно связать заголовок с областью через aria-labelledby.",
} satisfies ComponentContract;
