// Сценарии утверждённого макета. Список и состояние диалога меняются независимо.
export const listLabels = {
  list: "Есть записи",
  empty: "Пусто",
  loading: "Загрузка",
  error: "Ошибка загрузки",
  paginated: "Первая страница",
  "paginated-middle": "Средняя страница",
  "paginated-last": "Последняя страница",
  "search-results": "Поиск с результатом",
  "no-results": "Поиск без результатов",
  removing: "Удаление",
  "remove-error": "Отказ удаления",
} as const;

export const dialogLabels = {
  closed: "Закрыт",
  create: "Создание",
  invalid: "Короткое имя",
  "invalid-long": "Длинное имя",
  saving: "Сохранение",
  "create-failed": "Отказ создания",
} as const;

type List = keyof typeof listLabels;
type Dialog = keyof typeof dialogLabels;

export function characterScenarioId(list: List, dialog: Dialog) {
  return dialog === "closed" ? list : list + "-" + dialog;
}

export const characterListStates = Object.fromEntries(
  (Object.keys(listLabels) as List[]).flatMap((list) =>
    (Object.keys(dialogLabels) as Dialog[]).map(
      (dialog) =>
        [characterScenarioId(list, dialog), { list, dialog }] as const,
    ),
  ),
);
