import type { FrameGroup } from "@starter/design-catalog/model";

import type { ProfileState } from "./characterStates.ts";
import profileLabels from "../../../../opendesign/prototypes/profile/v2/scenarios.json" with { type: "json" };
import { exampleCharacters } from "../adapters/mock/characters.ts";

const states: Record<ProfileState, string> = profileLabels;

export default {
  group: "screens/character-profile",
  section: "screens",
  title: "Профиль персонажа",
  description: "Просмотр профиля и переименование персонажа на странице.",
  order: 1,
  width: 900,
  height: 580,
  states,
  artifactScenarios: {
    file: "prototypes/profile/v2/index.html",
    states: Object.keys(states),
  },
  legacyArtifacts: Object.fromEntries(
    Object.keys(states).map((id) => [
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
  artifactFixtures: exampleCharacters.map(({ id }) => id),
  activeRoute: "/characters",
} satisfies FrameGroup;
