import { dialogLabels, groups, listLabels } from "./frames.ts";
import {
  characterFrame,
  designFrameFile,
  dialogStates,
  listStates,
  profileStates,
} from "../app/utils/designFrames.ts";

export interface CatalogItem {
  id: string;
  title: string;
  description: string;
  width: number;
  height: number;
  controls: { label: string; options: { id: string; label: string }[] }[];
  frames: Record<string, string>;
  artifacts?: Record<string, string>;
  artifactLayout?: "app";
}

export function artifactPreviewFile(item: CatalogItem, key: string) {
  const file = item.artifacts?.[key];
  return file && item.artifactLayout === "app"
    ? `opendesign-build/pages/${file}`
    : file;
}

export interface CatalogSection {
  id: string;
  title: string;
  items: CatalogItem[];
  links?: { title: string; href: string }[];
}

export interface DesignPublication {
  catalog: string[];
  artifacts: Record<
    string,
    { entry: string; files: string[]; title?: string; variantFiles?: string[] }
  >;
}

export function catalogUsesFile(file: string) {
  return catalog.sections.some((section) =>
    section.items.some(
      (item) =>
        Object.values(item.frames).includes(file) ||
        Object.values(item.artifacts ?? {}).includes(file),
    ),
  );
}

export function publicationCatalog(
  publication: DesignPublication,
): typeof catalog {
  const prototypes = Object.entries(publication.artifacts).flatMap(
    ([slug, artifact]) => {
      const file = `prototypes/${slug}/${artifact.entry}`;
      if (!artifact.title || catalogUsesFile(file)) {
        return [];
      }
      return [
        {
          id: `published/${slug}`,
          title: artifact.title,
          description: "",
          width: 1000,
          height: 630,
          controls: [],
          frames: { "": file },
        },
      ];
    },
  );
  return {
    sections: catalog.sections.map((section) =>
      section.id === "prototypes"
        ? { ...section, items: [...section.items, ...prototypes] }
        : section,
    ),
  };
}

export function catalogData(publication: DesignPublication, editable: boolean) {
  return `window.openDesignCatalog = ${JSON.stringify({ ...publicationCatalog(publication), editable })};\n`;
}

function options(labels: Record<string, string>) {
  return Object.entries(labels).map(([id, label]) => ({ id, label }));
}

function item(
  group: string,
  title: string,
  description: string,
  width = 620,
  height = 360,
) {
  const states = options(groups[group]!);
  return {
    id: group.slice(group.lastIndexOf("/") + 1),
    title,
    description,
    width,
    height,
    controls:
      states.length > 1 ? [{ label: "Состояние", options: states }] : [],
    frames: Object.fromEntries(
      states.map(({ id }) => [
        states.length > 1 ? id : "",
        designFrameFile(`${group}/${id}`),
      ]),
    ),
  };
}

function receipt(
  view: "screen" | "component",
  title: string,
  description: string,
) {
  return {
    id: `receipt-${view}`,
    title,
    description,
    width: view === "screen" ? 780 : 500,
    height: view === "screen" ? 450 : 260,
    controls: [
      {
        label: "Доставка",
        options: options({ queued: "В очереди", received: "Доставлено" }),
      },
    ],
    frames: {
      queued: `prototypes/receipt/v1/${view}/queued.html`,
      received: `prototypes/receipt/v1/${view}/received.html`,
    },
  };
}

export const catalog: { sections: CatalogSection[] } = {
  sections: [
    {
      id: "screens",
      title: "Экраны",
      items: [
        {
          id: "characters",
          title: "Персонажи",
          description: "Поиск по имени, карточки персонажей и форма создания.",
          width: 1000,
          height: 630,
          artifacts: {
            "empty/invalid": "prototypes/characters/v1/empty-invalid.html",
          },
          artifactLayout: "app",
          controls: [
            { label: "Список", options: options(listLabels) },
            {
              label: "Диалог",
              options: options({ ...dialogLabels, closed: "Закрыт" }),
            },
          ],
          frames: Object.fromEntries(
            listStates.flatMap((list) =>
              dialogStates.map((dialog) => [
                `${list}/${dialog}`,
                designFrameFile(characterFrame(list, dialog)),
              ]),
            ),
          ),
        },
        {
          ...item(
            "screens/character-profile",
            "Профиль персонажа",
            "Просмотр профиля и переименование персонажа на странице.",
            900,
            580,
          ),
          artifacts: Object.fromEntries(
            profileStates.map((state) => [
              state,
              `prototypes/profile/v1/${state}.html`,
            ]),
          ),
          artifactLayout: "app",
        },
        item(
          "screens/home",
          "Главная",
          "Стартовая страница и навигация приложения.",
          1000,
          630,
        ),
        item(
          "screens/error",
          "Страница ошибки",
          "Ответ приложения на ошибку запроса.",
          900,
          550,
        ),
      ],
    },
    {
      id: "components",
      title: "Компоненты",
      items: [
        item(
          "components/button",
          "Кнопка",
          "Размеры, варианты и поведение кнопки при сохранении.",
        ),
        {
          ...item(
            "components/text-field",
            "Текстовое поле",
            "Ввод, подсказки и ошибки валидации.",
          ),
          artifacts: {
            "with-error": "prototypes/characters/v1/name-error.html",
          },
        },
        item(
          "components/card",
          "Карточка",
          "Контент, подвал и действие внутри карточки.",
        ),
        item(
          "components/modal",
          "Диалог",
          "Подтверждение действия и закрытие по клику на фон.",
        ),
        item(
          "components/avatar",
          "Аватар",
          "Инициалы, форма и размеры аватара.",
        ),
        item("components/badge", "Метка", "Цветовые варианты статуса."),
      ],
    },
    {
      id: "tokens",
      title: "Токены",
      links: [
        { title: "Образцы для HTML", href: "design-system/components.html" },
      ],
      items: [
        {
          ...item(
            "foundations/tokens",
            "Дизайн-токены",
            "Цвета, шкала отступов и типографика приложения.",
            780,
            560,
          ),
          controls: [
            {
              label: "Группа",
              options: options(groups["foundations/tokens"]!),
            },
          ],
        },
      ],
    },
    {
      id: "prototypes",
      title: "Прототипы",
      items: [
        {
          id: "profile-rename",
          title: "Переименование персонажа",
          description: "Сравнение двух эскизов переименования персонажа.",
          width: 1200,
          height: 700,
          controls: [],
          frames: { "": "prototypes/profile/index.html" },
        },
        receipt(
          "screen",
          "Отметка прибытия",
          "Пример из проекта доставки. Что видят водитель и диспетчер до и после восстановления связи.",
        ),
        receipt(
          "component",
          "Статус доставки",
          "Пример из проекта доставки. Отметка в очереди и после получения диспетчером.",
        ),
      ],
      links: [
        { title: "Эскиз витрины", href: "prototypes/catalog/index.html" },
      ],
    },
  ],
};
