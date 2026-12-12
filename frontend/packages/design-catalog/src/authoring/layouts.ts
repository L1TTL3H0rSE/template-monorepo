export const layouts = {
  blank: "С чистого листа",
  search: "Поиск с результатами",
  inline: "Форма в списке",
  drawer: "Боковая панель",
  dialog: "Диалог",
} as const;
export type Layout = keyof typeof layouts;
export const concepts: Layout[] = ["inline", "drawer", "dialog"];

export interface CompositionPart {
  file: string;
  part: string;
  append: boolean;
}
