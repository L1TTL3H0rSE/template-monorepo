import {
  characterFrame,
  dialogStates,
  listStates,
} from "../app/utils/designFrames.ts";

const listLabels = {
  list: "Список",
  empty: "Пусто",
  loading: "Загрузка",
  error: "Ошибка загрузки",
};
const dialogLabels = {
  closed: "",
  create: "новый персонаж",
  invalid: "ошибка имени",
  saving: "сохранение",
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
  },
  "foundations/tokens": {
    colors: "Цвета",
    spacings: "Отступы",
    typography: "Типографика",
  },
};
