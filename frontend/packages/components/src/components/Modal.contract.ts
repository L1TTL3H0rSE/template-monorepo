import type { ComponentContract } from "./component-contract.ts";

export default {
  example: {
    props: { title: "Удалить персонажа?", open: true },
    slots: { default: "Действие необратимо." },
  },
  modifiers: { size: ["small", "medium", "large"] },
  slots: {
    default: "Основное содержимое",
    header: "Заголовок диалога",
    footer: "Действия, например отмена и подтверждение",
  },
  tokens: [
    "z-index-modal",
    "radius-large",
    "shadow-04",
    "background-blackout-color",
    "modal-width-medium",
  ],
  behavior:
    "Дайте диалогу доступное имя. При открытии перенесите фокус внутрь, ограничьте Tab и Shift+Tab активным диалогом. По Escape закройте диалог и верните фокус на кнопку открытия. Заблокируйте прокрутку фона. Нативный dialog с showModal выполняет управление фокусом и блокирует взаимодействие с фоном.",
} satisfies ComponentContract;
