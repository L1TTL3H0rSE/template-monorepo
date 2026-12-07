<script setup lang="ts">
import { useCharacterProfileEditor } from "../composables/useCharacterProfileEditor";
import type { Character } from "../contracts/character";

import CharacterProfileScreen from "#screens/characters/CharacterProfileScreen.vue";

const props = defineProps<{
  character: Character;
  rename: (id: string, name: string) => Promise<Character>;
}>();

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
} = useCharacterProfileEditor(props.character, props.rename);
</script>

<template>
  <CharacterProfileScreen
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
