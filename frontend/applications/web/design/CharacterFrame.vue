<script setup lang="ts">
import { computed, ref, watch } from "vue";

import { exampleCharacters } from "../app/adapters/mock/characters";
import CharactersScreen from "../app/components/CharactersScreen.vue";
import { useCharacterForm } from "../app/composables/useCharacterForm";

const props = defineProps<{ state: string }>();
const [list, dialog] = props.state.split("-");
const records = ref(list === "list" ? [...exampleCharacters] : []);
const search = ref("");
const open = ref(Boolean(dialog));
const pinnedSaving = ref(dialog === "saving");

const { form, submit } = useCharacterForm({
  name: pinnedSaving.value ? "Ива" : "",
});
if (dialog === "invalid") {
  form.setErrors({ name: "Минимум 2 символа" });
}
const filtered = computed(() => {
  const query = search.value.trim().toLowerCase();
  return query.length < 2
    ? records.value
    : records.value.filter((item) => item.name.toLowerCase().includes(query));
});
let nextId = 1;
async function create() {
  if (
    await submit(async (draft) => {
      records.value.unshift({
        id: `fixture-${nextId++}`,
        name: draft.name,
        status: "draft",
        createdAt: new Date(),
      });
    })
  ) {
    open.value = false;
    form.reset({ name: "" });
  }
}
async function remove(id: string) {
  records.value = records.value.filter((item) => item.id !== id);
}

watch(open, () => {
  pinnedSaving.value = false;
});
</script>

<template>
  <CharactersScreen
    v-model:search="search"
    v-model:open="open"
    v-model:name="form.values.name"
    :items="filtered"
    :pending="list === 'loading'"
    :error="list === 'error' ? 'Не удалось загрузить персонажей' : null"
    :page="1"
    :total-pages="1"
    :name-error="form.errors.name"
    :saving="pinnedSaving || form.submitting.value"
    :create="create"
    :remove="remove"
  />
</template>
