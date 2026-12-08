import type { ComponentContract } from "./component-contract.ts";

export default {
  example: { props: { label: "Сохранить" } },
  bindings: {
    props: {
      icon: ["search"],
      sideIcon: ["search"],
      onClick: ["complete", "reject"],
      onSideClick: ["complete", "reject"],
    },
    slots: { side: "search" },
  },
  matrix: {
    mode: "shared",
    excluded: [
      {
        match: { variant: "icon" },
        reason:
          "Для варианта с иконкой нужна отдельная фикстура иконки и доступного имени.",
      },
    ],
  },
  modifiers: {
    variant: ["default", "outlined", "text", "icon"],
    size: ["small", "medium", "large"],
    color: ["primary", "secondary", "error", "warning", "success", "info"],
    "is-loading": [true],
  },
  slots: {
    side: "Декоративная иконка. Самостоятельное действие используйте отдельной кнопкой.",
  },
  tokens: [
    "radius-medium",
    "primary-main-color",
    "primary-focus-visible-color",
  ],
  behavior:
    "Для действия используйте button, для перехода — a с href. Кнопке с иконкой нужно доступное имя. Во время запроса поставьте is-loading и aria-busy и заблокируйте повтор. Покажите отказ рядом с действием и разрешите повтор.",
} satisfies ComponentContract;
