<script setup lang="ts">
import { ref } from "vue";

import CharacterProfilePending from "./CharacterProfilePending.vue";
import CharacterProfileScreen from "./CharacterProfileScreen.vue";
import {
  MockCharacterAdapter,
  takenCharacterName,
  takenCharacterNameMessage,
} from "../adapters/mock/character-adapter";
import { exampleCharacters } from "../adapters/mock/characters";
import type { ProfileState } from "../utils/designFrames";

const props = defineProps<{ state: ProfileState; fixture?: string }>();
const character = props.fixture
  ? exampleCharacters.find(({ id }) => id === props.fixture)
  : exampleCharacters[0];
if (!character) {
  throw new Error("Неизвестная фикстура профиля: " + props.fixture);
}
const api = new MockCharacterAdapter();
const state = ref(props.state);
</script>

<template>
  <CharacterProfilePending
    v-if="state === 'page-loading' || state === 'page-error'"
    :error="state === 'page-error' ? 'Не удалось загрузить персонажа' : ''"
    @retry="state = 'view'"
  />
  <CharacterProfileScreen
    v-else
    :character="character"
    :rename="api.rename.bind(api)"
    :initial-state="state"
    :initial-rejection="
      state === 'name-taken'
        ? { name: takenCharacterName, message: takenCharacterNameMessage }
        : undefined
    "
  />
</template>
