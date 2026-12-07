<script setup lang="ts">
import { TextField } from "@starter/components";
import { ref } from "vue";

import { exampleCharacters } from "../../app/adapters/mock/characters";
import { profileEditorFixture } from "../fixtures/profileEditor";

const props = defineProps<{ state: string }>();
const status = {
  "profile-name-short": "invalid",
  "profile-name-long": "invalid-long",
  "profile-name-taken": "name-taken",
} as const;
type FieldState = keyof typeof status;
const initial = profileEditorFixture(
  status[props.state as FieldState] ?? "edit",
  exampleCharacters[0]!.name,
);
const name = ref(props.state === "search" ? "" : initial.name);
const error = ref(initial.nameError);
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
      v-model="name"
      data-design-element="profile-name"
      label="Имя персонажа"
      instruction="От 2 до 60 символов"
      :error="error"
      required
      @update:model-value="error = undefined"
    />
  </div>
</template>
