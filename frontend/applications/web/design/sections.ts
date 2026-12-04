import type { CatalogSection } from "@starter/design-catalog/model";

export const sections: CatalogSection[] = [
  {
    id: "screens",
    title: "Экраны",
    items: [],
  },
  {
    id: "components",
    title: "Компоненты",
    items: [],
  },
  {
    id: "tokens",
    title: "Токены",
    links: [
      {
        title: "Образцы для HTML",
        href: "design-system/components.html",
      },
    ],
    items: [],
  },
  {
    id: "prototypes",
    title: "Прототипы",
    items: [
      {
        id: "profile-rename",
        title: "Переименование персонажа",
        description: "Выбранный вариант редактирования имени в профиле.",
        width: 1200,
        height: 700,
        controls: [],
        frames: {
          "": "prototypes/profile/inline-edit.html",
        },
      },
      {
        id: "receipt-screen",
        title: "Отметка прибытия",
        description:
          "Пример из проекта доставки. Что видят водитель и диспетчер до и после восстановления связи.",
        width: 780,
        height: 450,
        controls: [
          {
            label: "Доставка",
            options: [
              {
                id: "queued",
                label: "В очереди",
              },
              {
                id: "received",
                label: "Доставлено",
              },
            ],
          },
        ],
        frames: {
          queued: "prototypes/receipt/v1/screen/queued.html",
          received: "prototypes/receipt/v1/screen/received.html",
        },
      },
      {
        id: "receipt-component",
        title: "Статус доставки",
        description:
          "Пример из проекта доставки. Отметка в очереди и после получения диспетчером.",
        width: 500,
        height: 260,
        controls: [
          {
            label: "Доставка",
            options: [
              {
                id: "queued",
                label: "В очереди",
              },
              {
                id: "received",
                label: "Доставлено",
              },
            ],
          },
        ],
        frames: {
          queued: "prototypes/receipt/v1/component/queued.html",
          received: "prototypes/receipt/v1/component/received.html",
        },
      },
    ],
  },
];
