import type { ComponentContract } from "./component-contract.ts";

export default {
  example: { props: { label: "Имя персонажа", hint: "От 2 до 60 символов" } },
  modifiers: { size: ["small", "medium", "large"], invalid: [true] },
  slots: {},
  tokens: [
    "radius-medium",
    "secondary-border-color",
    "primary-main-color",
    "error-default-color",
    "type-p-s-font-size",
  ],
  behavior:
    "Свяжите label с input через for и id. Инструкцию оставляйте видимой при исправлении. Ошибка заменяет обычную подсказку и получает role=alert. Свяжите видимые описания с полем через aria-describedby, поставьте aria-invalid. Размер оформления оформляйте на обёртке.",
} satisfies ComponentContract;
