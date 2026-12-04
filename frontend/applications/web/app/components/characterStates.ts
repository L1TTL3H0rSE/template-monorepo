export const listLabels = {
  list: "Есть записи",
  empty: "Пусто",
  loading: "Загрузка",
  error: "Ошибка загрузки",
  paginated: "Пагинация",
  "remove-error": "Отказ удаления",
} as const;
export const dialogLabels = {
  closed: "Закрыт",
  create: "Создание",
  invalid: "Ошибка имени",
  saving: "Сохранение",
} as const;
type List = keyof typeof listLabels;
type Dialog = keyof typeof dialogLabels;
const listStates = Object.keys(listLabels) as List[];
const dialogStates = Object.keys(dialogLabels) as Dialog[];
export const profileLabels = {
  view: "Просмотр",
  edit: "Редактирование",
  invalid: "Ошибка имени",
  "invalid-long": "Ошибка длины имени",
  saving: "Сохранение",
  "name-taken": "Имя уже занято",
  "page-loading": "Загрузка профиля",
  "page-error": "Не удалось загрузить профиль",
} as const;
export type ProfileState = keyof typeof profileLabels;
export type ProfileEditorState = Exclude<
  ProfileState,
  "page-loading" | "page-error"
>;

export const characterListStates = Object.fromEntries(
  listStates.flatMap((list) =>
    (list === "paginated" || list === "remove-error"
      ? ["closed" as const]
      : dialogStates
    ).map(
      (dialog) =>
        [
          characterFrame(list, dialog).slice("screens/characters/".length),
          { list, dialog },
        ] as const,
    ),
  ),
);

export function characterProfileFrame(state: ProfileState): string {
  return `screens/character-profile/${state}`;
}

export function characterFrame(
  list: (typeof listStates)[number],
  dialog: (typeof dialogStates)[number],
): string {
  return `screens/characters/${dialog === "closed" ? list : `${list}-${dialog}`}`;
}
