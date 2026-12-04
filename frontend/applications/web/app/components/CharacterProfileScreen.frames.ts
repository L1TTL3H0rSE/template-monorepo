import type { FrameGroup } from "@starter/design-catalog/model";

import { profileLabels } from "./characterStates.ts";
import { exampleCharacters } from "../adapters/mock/characters.ts";

export default {
  group: "screens/character-profile",
  section: "screens",
  title: "Профиль персонажа",
  description: "Просмотр профиля и переименование персонажа на странице.",
  order: 1,
  width: 900,
  height: 580,
  states: profileLabels,
  artifacts: Object.fromEntries(
    Object.keys(profileLabels).map((id) => [
      id,
      "prototypes/profile/v1/" + id + ".html",
    ]),
  ),
  routes: Object.fromEntries(
    exampleCharacters.map(({ id }) => [
      "/characters/" + id,
      { state: "view", fixture: id },
    ]),
  ),
  artifactFixture: exampleCharacters[0]!.id,
  activeRoute: "/characters",
} satisfies FrameGroup;
