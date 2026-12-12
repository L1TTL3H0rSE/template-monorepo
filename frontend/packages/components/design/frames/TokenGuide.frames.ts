import type { FrameGroup } from "@starter/design-catalog/model";

export default {
  group: "foundations/tokens",
  purpose: "documentation",
  section: "tokens",
  title: "Дизайн-токены",
  description: "Цвета, шкала отступов и типографика приложения.",
  order: 0,
  width: 780,
  height: 560,
  states: {
    colors: "Цвета",
    spacings: "Отступы",
    typography: "Типографика",
  },
  artifacts: {},
  controls: [
    {
      label: "Группа",
      options: [
        {
          id: "colors",
          label: "Цвета",
        },
        {
          id: "spacings",
          label: "Отступы",
        },
        {
          id: "typography",
          label: "Типографика",
        },
      ],
    },
  ],
} satisfies FrameGroup;
