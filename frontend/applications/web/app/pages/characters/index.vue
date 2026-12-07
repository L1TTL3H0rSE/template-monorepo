<script lang="ts" setup>
import CharactersScreen from "#screens/characters/CharactersScreen.vue";
import { characterListDesign } from "~/adapters/characterDesign";
import { useCharacterForm } from "~/composables/useCharacterForm";
import { useCharacterRemoval } from "~/composables/useCharacterRemoval";
import { useCharactersStore } from "~/stores/characters";

useHead({ title: "Персонажи" });
const store = useCharactersStore();
const { form, actionError, submit } = useCharacterForm();

const { removals, removeCharacter } = useCharacterRemoval(store.remove);

const createOpen = ref(false);

const design = computed(() =>
  characterListDesign({
    items: store.items,
    removals: removals.value,
    pending: store.pending,
    error: store.error,
    search: store.search.raw,
    page: store.pagination.page,
    totalPages: store.pagination.totalPages,
    open: createOpen.value,
    saving: form.submitting.value,
    name: form.values.name,
    nameError: form.errors.name,
    createError: actionError.value,
  }),
);

async function onCreate() {
  const created = await submit(async (draft) => {
    await store.create(draft);
  });

  if (created) {
    createOpen.value = false;
    form.reset({ name: "" });
  }
}

onMounted(() => void store.load());
</script>

<template>
  <CharactersScreen
    v-model:search="store.search.raw"
    v-model:name="form.values.name"
    v-model:open="createOpen"
    :items="store.items"
    :pending="store.pending"
    :error="store.error"
    :page="store.pagination.page"
    :total-pages="store.pagination.totalPages"
    :saving="form.submitting.value"
    :name-error="form.errors.name"
    :create-error="actionError"
    v-bind="design"
    :removals="removals"
    @create="onCreate"
    @remove="removeCharacter"
    @update:name="form.setErrors({})"
    @previous="store.pagination.previous()"
    @next="store.pagination.next()"
  />
</template>
