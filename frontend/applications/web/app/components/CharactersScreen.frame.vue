<script setup lang="ts">
import { usePagination } from "@starter/shared/data";
import { computed, ref, watch } from "vue";

import type { RemovalState } from "./CharacterCard.vue";
import CharactersScreen from "./CharactersScreen.vue";
import { characterListStates } from "../../../../opendesign/prototypes/characters/v2/scenarios.ts";
import { exampleCharacters } from "../adapters/mock/characters";
import { useCharacterForm } from "../composables/useCharacterForm";
import { readCharacterPage } from "../utils/characterFixtures";

const props = defineProps<{ state: string; fixture?: string }>();
const snapshot = readCharacterPage(props.fixture);
const { list, dialog } = characterListStates[props.state]!;
const paginated = list.startsWith("paginated");
const pagination = usePagination(
  snapshot
    ? Math.ceil(exampleCharacters.length / snapshot.pages)
    : list === "paginated-middle"
      ? 1
      : 2,
);
const { page, offset, perPage, totalPages } = pagination;
const records = ref(
  ["empty", "error", "loading"].includes(list) ? [] : [...exampleCharacters],
);

const removals = ref<Record<string, RemovalState | undefined>>(
  snapshot?.removals ?? {},
);
const firstId = exampleCharacters[0]!.id;
if (!snapshot && list === "remove-error") {
  removals.value[firstId] = {
    error: "Не удалось удалить персонажа. Попробуйте ещё раз.",
  };
}
if (!snapshot && list === "removing") {
  removals.value[firstId] = { pending: true };
}
const search = ref(
  list === "search-results"
    ? "Кас"
    : list === "no-results"
      ? "Нет совпадений"
      : "",
);
const open = ref(dialog !== "closed");
const pinnedSaving = ref(dialog === "saving");

const { form, actionError, submit } = useCharacterForm({
  name:
    dialog === "invalid-long"
      ? "А".repeat(61)
      : pinnedSaving.value || dialog === "create-failed"
        ? "Ива"
        : "",
});
if (dialog === "invalid") {
  form.setErrors({ name: "Минимум 2 символа" });
}
if (dialog === "invalid-long") {
  form.setErrors({ name: "Максимум 60 символов" });
}
if (dialog === "create-failed") {
  actionError.value = "Не удалось создать персонажа. Попробуйте ещё раз.";
}
const filtered = computed(() => {
  const query = search.value.trim().toLowerCase();
  return query.length < 2
    ? records.value
    : records.value.filter((item) => item.name.toLowerCase().includes(query));
});
const items = computed(() => {
  if (snapshot && page.value === snapshot.page) {
    return snapshot.items.filter((item) =>
      filtered.value.some(({ id }) => id === item.id),
    );
  }
  return paginated || snapshot
    ? filtered.value.slice(offset.value, offset.value + perPage.value)
    : filtered.value;
});

watch(search, pagination.reset);
watch(
  () => (snapshot ? snapshot.pages * perPage.value : filtered.value.length),
  pagination.setTotal,
  { immediate: true },
);
if (snapshot) {
  page.value = snapshot.page;
} else if (list === "paginated-middle" || list === "paginated-last") {
  pagination.next();
}

let nextId = 1;
async function create() {
  if (
    await submit(async (draft) => {
      await new Promise((resolve) => setTimeout(resolve, 180));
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
  await new Promise((resolve) => setTimeout(resolve, 180));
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
    v-model:removals="removals"
    v-model:name="form.values.name"
    :items="items"
    :pending="list === 'loading'"
    :error="list === 'error' ? 'Не удалось загрузить персонажей' : null"
    :page="page"
    :total-pages="snapshot || paginated ? totalPages : 1"
    :name-error="form.errors.name"
    :create-error="actionError"
    :saving="pinnedSaving || form.submitting.value"
    :create="create"
    :remove="remove"
    @update:name="form.setErrors({})"
    @previous="pagination.previous"
    @next="pagination.next"
  />
</template>
