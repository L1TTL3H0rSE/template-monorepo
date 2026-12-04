type ControlValue = string | number | boolean;

interface ComponentContract {
  example?: {
    props?: Record<string, ControlValue>;
    slots?: Record<string, string>;
  };
  matrix?: {
    axes?: string[];
    excluded?: { match: Record<string, ControlValue>; reason: string }[];
  };
  modifiers: Record<string, ControlValue[]>;
  slots: Record<string, string>;
  tokens: string[];
  behavior: string;
  states: Record<string, string>;
}

export const components: Record<string, ComponentContract> = {
  Avatar: {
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
    states: {
      initials:
        '<span class="avatar" size="medium" aria-hidden="true"><span class="avatar__fallback">ЭП</span></span> Эйра Полуночная',
      square:
        '<span class="avatar" size="large" square aria-hidden="true"><span class="avatar__fallback">АФ</span></span> Аргус Филч',
    },
  },
  Badge: {
    example: { props: { label: "В очереди" } },
    matrix: { axes: ["tone"] },
    modifiers: {
      tone: ["neutral", "primary", "success", "warning", "error", "info"],
      subtle: [true],
    },
    slots: {},
    tokens: [
      "radius-small",
      "warning-emphasis-color",
      "success-emphasis-color",
    ],
    behavior:
      "Статус имеет текст. Цвет помогает различить статусы, когда видна подпись. Для изменения, о котором нужно сообщить, используйте отдельную область с role=status.",
    states: {
      default: '<span class="badge" tone="success">Доставлено</span>',
      subtle: '<span class="badge" tone="warning" subtle>В очереди</span>',
    },
  },
  Button: {
    example: { props: { label: "Сохранить" } },
    matrix: {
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
    states: {
      primary:
        '<button class="button" type="button" size="medium" color="primary"><span class="button__label">Сохранить</span></button>',
      link: '<a class="button" variant="outlined" size="medium" color="primary" href="#text-field"><span class="button__label">К текстовому полю</span></a>',
      loading:
        '<button class="button" type="button" size="medium" color="primary" is-loading aria-busy="true" disabled><span class="button__label">Сохранить</span><span class="button__loader" aria-hidden="true"></span></button>',
    },
  },
  Card: {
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
    states: {
      "with-footer":
        '<article class="card" variant="outlined" padding="regular" aria-labelledby="sample-card-title"><header class="card__header"><h3 class="card__title" id="sample-card-title">Карточка персонажа</h3></header><div class="card__body"><p>Персонаж опубликован.</p></div><footer class="card__footer"><a href="#avatar">Подробнее</a></footer></article>',
    },
  },
  Modal: {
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
    states: {
      default:
        '<button class="button" color="primary" type="button" data-open-dialog="sample-dialog"><span class="button__label">Открыть диалог</span></button><dialog class="modal__window" id="sample-dialog" aria-labelledby="sample-dialog-title"><form method="dialog"><header class="modal__header"><h3 class="modal__title" id="sample-dialog-title">Удалить персонажа?</h3><button class="modal__close" aria-label="Закрыть" value="cancel">×</button></header><div class="modal__body"><p>Удалённого персонажа нельзя восстановить.</p></div><footer class="modal__footer"><button class="button" variant="text" color="secondary" value="cancel" autofocus><span class="button__label">Отмена</span></button><button class="button" color="error" value="confirm"><span class="button__label">Удалить</span></button></footer></form></dialog>',
    },
  },
  TextField: {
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
    states: {
      hint: '<div class="text-field" size="medium"><label class="text-field__label" for="sample-search">Поиск по имени</label><input class="text-field__input" type="search" id="sample-search" aria-describedby="sample-search-hint"><p class="text-field__description" id="sample-search-hint">Поиск начинается с двух символов</p></div>',
      invalid:
        '<div class="text-field" size="medium" invalid><label class="text-field__label" for="sample-name">Имя <span class="text-field__required" aria-hidden="true">*</span></label><input class="text-field__input" id="sample-name" required aria-invalid="true" aria-describedby="sample-name-instruction sample-name-error"><p class="text-field__instruction" id="sample-name-instruction">От 2 до 60 символов</p><p class="text-field__description" id="sample-name-error" role="alert">Это имя уже занято. Введите другое.</p></div>',
    },
  },
};
