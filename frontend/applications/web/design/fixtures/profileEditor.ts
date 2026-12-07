import {
  takenCharacterName,
  takenCharacterNameMessage,
} from "../../app/adapters/mock/character-adapter";
import type { ProfileState } from "../../app/utils/designFrames";

export function profileEditorFixture(state: ProfileState, name: string) {
  const editor: {
    open: boolean;
    saving: boolean;
    name: string;
    nameError?: string;
  } = {
    open: state !== "view" && !state.startsWith("page-"),
    saving: state === "saving",
    name,
  };
  switch (state) {
    case "invalid":
      return { ...editor, name: "", nameError: "Минимум 2 символа" };
    case "invalid-long":
      return {
        ...editor,
        name: "А".repeat(61),
        nameError: "Максимум 60 символов",
      };
    case "name-taken":
      return {
        ...editor,
        name: takenCharacterName,
        nameError: takenCharacterNameMessage,
      };
    default:
      return editor;
  }
}
