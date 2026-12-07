<script setup lang="ts">
import { usePagination } from "@starter/shared/data";
import { computed, ref, watch } from "vue";

import { characterListDesign } from "../../app/adapters/characterDesign";
import { useCharacterForm } from "../../app/composables/useCharacterForm";
import { useCharacterRemoval } from "../../app/composables/useCharacterRemoval";
import { characterListFixture } from "../fixtures/characterPage";

import CharactersScreen from "#screens/characters/CharactersScreen.vue";

const props = defineProps<{ state: string; fixture?: string }>();
const initial = characterListFixture(props.state, props.fixture);
const { snapshot, list, paginated, pending, error } = initial;
const pagination = usePagination(initial.pageSize);
const { removals, removeCharacter } = useCharacterRemoval(remove);
const { form, actionError, submit } = useCharacterForm({ name: initial.name });

const { page, offset, perPage, totalPages } = pagination;
const records = ref(initial.records);
const search = ref(initial.search);
const open = ref(initial.open);
const pinnedSaving = ref(initial.saving);
removals.value = initial.removals;
if (initial.nameError) {
  form.setErrors({ name: initial.nameError });
}
actionError.value = initial.createError;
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

const pages = computed(() => (snapshot || paginated ? totalPages.value : 1));
const saving = computed(() => pinnedSaving.value || form.submitting.value);
const design = computed(() =>
  characterListDesign({
    items: items.value,
    removals: removals.value,
    pending,
    error,
    search: search.value,
    page: page.value,
    totalPages: pages.value,
    open: open.value,
    saving: saving.value,
    name: form.values.name,
    nameError: form.errors.name,
    createError: actionError.value,
  }),
);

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
    v-bind="design"
    v-model:name="form.values.name"
    :removals="removals"
    :items="items"
    :pending="pending"
    :error="error"
    :page="page"
    :total-pages="pages"
    :name-error="form.errors.name"
    :create-error="actionError"
    :saving="saving"
    @create="create"
    @remove="removeCharacter"
    @update:name="form.setErrors({})"
    @previous="pagination.previous"
    @next="pagination.next"
  />
</template>
