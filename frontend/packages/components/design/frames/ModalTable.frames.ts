import type { FrameGroup } from "@starter/design-catalog/model";

export default {
  source: "../../src/components/Modal.vue",
  extend: true,
  group: "components/modal",
  section: "components",
  title: "Подтверждение в таблице",
  description: "Возврат к выбранной записи после отмены удаления.",
  order: 3,
  states: { table: "Удаление из таблицы" },
  scenarios: {
    table: [
      {
        id: "cancel-delete",
        title: "Отменить удаление на третьей странице",
        steps: [
          { action: "click", role: "button", name: "Страница 3" },
          { action: "click", role: "button", name: "Запись 5" },
          { action: "click", role: "button", name: "Удалить" },
          { action: "visible", role: "dialog", name: "Удалить запись 5?" },
          { action: "click", role: "button", name: "Отмена" },
          { action: "hidden", role: "dialog", name: "Удалить запись 5?" },
          { action: "focused", role: "button", name: "Удалить" },
          { action: "text", element: "selection", value: "Выбрана запись 5" },
        ],
      },
    ],
  },
} satisfies FrameGroup;
