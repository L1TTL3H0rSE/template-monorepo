import fixtures from "../../../fixtures/characters.json" with { type: "json" };
import type { Character } from "../../contracts/character";

export const exampleCharacters: Character[] = fixtures.records.map((record) => {
  const { status } = record;
  const createdAt = new Date(record.createdAt);
  if (
    (status !== "published" && status !== "archived" && status !== "draft") ||
    !Number.isFinite(createdAt.getTime())
  ) {
    throw new Error("Проверьте статус и дату персонажа " + record.id);
  }
  return { ...record, status, createdAt };
});
