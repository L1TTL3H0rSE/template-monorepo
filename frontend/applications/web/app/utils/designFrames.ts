export type ProfileState =
  | "view"
  | "edit"
  | "invalid"
  | "invalid-long"
  | "saving"
  | "name-taken"
  | "page-loading"
  | "page-error";
export type ProfileEditorState = Exclude<
  ProfileState,
  "page-loading" | "page-error"
>;

export function characterProfileFrame(state: ProfileState): string {
  return `screens/character-profile/${state}`;
}

export function characterFrame(list: string, dialog: string): string {
  return (
    "screens/characters/" + (dialog === "closed" ? list : list + "-" + dialog)
  );
}
