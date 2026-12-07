<script setup lang="ts">
import { ref } from "vue";

import { MockCharacterAdapter } from "../../app/adapters/mock/character-adapter";
import { exampleCharacters } from "../../app/adapters/mock/characters";
import { useCharacterProfileEditor } from "../../app/composables/useCharacterProfileEditor";
import {
  characterProfileFrame,
  type ProfileState,
} from "../../app/utils/designFrames";
import { profileEditorFixture } from "../fixtures/profileEditor";

import CharacterProfileScreen from "#screens/characters/CharacterProfileScreen.vue";
import CharacterProfilePending from "#screens/characters/components/CharacterProfilePending.vue";

const props = defineProps<{ state: ProfileState; fixture?: string }>();
const character = props.fixture
  ? exampleCharacters.find(({ id }) => id === props.fixture)
  : exampleCharacters[0];
if (!character) {
  throw new Error("Неизвестная фикстура профиля: " + props.fixture);
}
const api = new MockCharacterAdapter();

const {
  saved,
  editing,
  saving,
  notice,
  form,
  actionError,
  instruction,
  fieldFrame,
  screen,
  fixture,
  openEditor,
  cancel,
  save,
} = useCharacterProfileEditor(
  character,
  api.rename.bind(api),
  profileEditorFixture(props.state, character.name),
);

const state = ref(props.state);
</script>

<template>
  <CharacterProfilePending
    v-if="state === 'page-loading' || state === 'page-error'"
    :error="state === 'page-error' ? 'Не удалось загрузить персонажа' : ''"
    :screen="characterProfileFrame(state)"
    @retry="state = 'view'"
  />
  <CharacterProfileScreen
    v-else
    v-model:name="form.values.name"
    :character="saved"
    :editing="editing"
    :saving="saving"
    :notice="notice"
    :instruction="instruction"
    :name-error="form.errors.name"
    :action-error="actionError"
    :field-frame="fieldFrame"
    :screen="screen"
    :fixture="fixture"
    @update:name="form.setErrors({})"
    @edit="openEditor"
    @cancel="cancel"
    @save="save"
  />
</template>
