<script setup lang="ts">
import { usePagination } from "@starter/shared/data";
import { computed, ref, watch } from "vue";

import CharactersScreen from "./CharactersScreen.vue";
import { exampleCharacters } from "../adapters/mock/characters";
import { useCharacterForm } from "../composables/useCharacterForm";
import { CharacterActionError } from "../contracts/character";
import { characterListStates } from "../utils/designFrames";

const props = defineProps<{ state: string }>();
const { list, dialog } = characterListStates[props.state]!;
const pagination = usePagination(
  list === "paginated" ? 2 : exampleCharacters.length,
);
const { page, offset, perPage, totalPages } = pagination;
const records = ref(
  ["list", "paginated", "remove-error"].includes(list)
    ? [...exampleCharacters]
    : [],
);

let rejectRemoval = list === "remove-error";
const search = ref("");
const open = ref(dialog !== "closed");
const pinnedSaving = ref(dialog === "saving");

const { form, actionError, submit } = useCharacterForm({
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
const items = computed(() =>
  list === "paginated"
    ? filtered.value.slice(offset.value, offset.value + perPage.value)
    : filtered.value,
);

watch(search, pagination.reset);
watch(() => filtered.value.length, pagination.setTotal, { immediate: true });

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
  if (rejectRemoval) {
    rejectRemoval = false;
    throw new CharacterActionError(
      "Не удалось удалить персонажа. Попробуйте ещё раз.",
    );
  }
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
    :items="items"
    :pending="list === 'loading'"
    :error="list === 'error' ? 'Не удалось загрузить персонажей' : null"
    :page="page"
    :total-pages="list === 'paginated' ? totalPages : 1"
    :name-error="form.errors.name"
    :create-error="actionError"
    :saving="pinnedSaving || form.submitting.value"
    :create="create"
    :remove="remove"
    @previous="pagination.previous"
    @next="pagination.next"
  />
</template>
