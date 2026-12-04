<script setup lang="ts">
import { TextField } from "@starter/components";
import { ref } from "vue";

import {
  takenCharacterName,
  takenCharacterNameMessage,
} from "../adapters/mock/character-adapter";
import { exampleCharacters } from "../adapters/mock/characters";
import { useCharacterForm } from "../composables/useCharacterForm";

const props = defineProps<{ state: string }>();

const {
  NAME_MIN,
  NAME_MAX,
  form: profileForm,
  validate,
} = useCharacterForm({
  name: props.state === "profile-name-short" ? "" : exampleCharacters[0]!.name,
});

const name = ref("");

if (props.state === "profile-name-long") {
  profileForm.values.name = "А".repeat(NAME_MAX + 1);
}
if (
  props.state === "profile-name-short" ||
  props.state === "profile-name-long"
) {
  validate();
}
if (props.state === "profile-name-taken") {
  profileForm.values.name = takenCharacterName;
  profileForm.setErrors({ name: takenCharacterNameMessage });
}
</script>

<template>
  <div class="field-samples">
    <TextField
      v-if="state === 'search'"
      v-model="name"
      type="search"
      aria-label="Поиск по имени"
      placeholder="Поиск по имени"
      hint="Поиск начинается с двух символов"
    />
    <TextField
      v-else-if="state.startsWith('profile-name')"
      v-model="profileForm.values.name"
      data-design-element="profile-name"
      label="Имя персонажа"
      :instruction="`От ${NAME_MIN} до ${NAME_MAX} символов`"
      :error="profileForm.errors.name"
      required
      @update:model-value="profileForm.setErrors({})"
    />
  </div>
</template>
