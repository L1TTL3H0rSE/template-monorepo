import {
  characterFrame,
  dialogStates,
  listStates,
  profileStates,
} from "../app/utils/designFrames.ts";

export const listLabels = {
  list: "Есть записи",
  empty: "Пусто",
  loading: "Загрузка",
  error: "Ошибка загрузки",
};
export const dialogLabels = {
  closed: "",
  create: "Создание",
  invalid: "Ошибка имени",
  saving: "Сохранение",
};

const profileLabels = {
  view: "Просмотр",
  edit: "Редактирование",
  invalid: "Ошибка имени",
  "invalid-long": "Ошибка длины имени",
};

export const groups: Record<string, Record<string, string>> = {
  "screens/home": { default: "Главная" },
  "screens/characters": Object.fromEntries(
    listStates.flatMap((list) =>
      dialogStates.map((dialog) => [
        characterFrame(list, dialog).split("/").pop()!,
        [listLabels[list], dialogLabels[dialog]].filter(Boolean).join(" · "),
      ]),
    ),
  ),
  "screens/character-profile": Object.fromEntries(
    profileStates.map((state) => [state, profileLabels[state]]),
  ),
  "screens/error": { "404": "Страница не найдена", "500": "Ошибка сервера" },
  "components/avatar": {
    initials: "Инициалы",
    sizes: "Размеры",
    square: "Квадрат",
    "broken-image": "Ошибка изображения",
  },
  "components/badge": { tones: "Тоны", subtle: "Приглушённые" },
  "components/button": {
    primary: "Основная",
    sizes: "Размеры",
    variants: "Варианты",
    colors: "Цвета",
    disabled: "Недоступна",
    loading: "Загрузка",
    "async-click": "Сохранение по нажатию",
  },
  "components/card": {
    elevated: "С тенью",
    outlined: "С границей",
    "with-footer": "С подвалом",
    "with-action": "С действием",
    character: "Карточка персонажа",
  },
  "components/modal": {
    default: "Подтверждение",
    large: "Большое окно",
    "persistent-backdrop": "Клик по фону сохраняет окно",
  },
  "components/text-field": {
    default: "Обычное",
    "with-hint": "С подсказкой",
    "with-error": "С ошибкой",
    required: "Обязательное",
    disabled: "Недоступно",
    sizes: "Размеры",
    search: "Поиск по имени",
    "profile-name": "Имя в профиле",
    "profile-name-short": "Короткое имя в профиле",
    "profile-name-long": "Длинное имя в профиле",
  },
  "foundations/tokens": {
    colors: "Цвета",
    spacings: "Отступы",
    typography: "Типографика",
  },
};
