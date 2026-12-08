import type { ComponentContract } from "./component-contract.ts";

export default {
  example: { props: { label: "В очереди" } },
  matrix: { mode: "shared", axes: ["tone"] },
  modifiers: {
    tone: ["neutral", "primary", "success", "warning", "error", "info"],
    subtle: [true],
  },
  slots: {},
  tokens: ["radius-small", "warning-emphasis-color", "success-emphasis-color"],
  behavior:
    "Статус имеет текст. Цвет помогает различить статусы, когда видна подпись. Для изменения, о котором нужно сообщить, используйте отдельную область с role=status.",
} satisfies ComponentContract;
