import type { CatalogSection } from "@starter/design-catalog/model";

export const sections: CatalogSection[] = [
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
        frames: { "": "prototypes/profile/v2/index.html" },
      },
    ],
  },
];
