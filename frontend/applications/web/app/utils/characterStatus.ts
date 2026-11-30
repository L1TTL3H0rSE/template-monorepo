import type { CharacterStatus } from "~/contracts/character";

export const characterStatuses = {
  published: { label: "Опубликован", tone: "success" },
  draft: { label: "Черновик", tone: "warning" },
  archived: { label: "В архиве", tone: "neutral" },
} as const satisfies Record<
  CharacterStatus,
  { label: string; tone: "success" | "warning" | "neutral" }
>;
