<script lang="ts" setup>
import CharactersScreen from "~/components/CharactersScreen.vue";
import { useCharacterForm } from "~/composables/useCharacterForm";
import { useCharactersStore } from "~/stores/characters";

useHead({ title: "Персонажи" });
const store = useCharactersStore();
const { form, submit } = useCharacterForm();

const createOpen = ref(false);

async function onCreate() {
  const created = await submit(async (draft) => {
    await store.create(draft);
  });

  if (created) {
    createOpen.value = false;
    form.reset({ name: "" });
  }
}

// Первая загрузка через onMounted, а не в setup: провайдер mock работает и на
// сервере, но реальный HTTP-запрос из SSR ушёл бы без токена пользователя.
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
    :create="onCreate"
    :remove="store.remove"
    @previous="store.pagination.previous()"
    @next="store.pagination.next()"
  >
    <template #default="{ screen }">
      <DevOnly><LazyDesignInspector :screen="screen" /></DevOnly>
    </template>
  </CharactersScreen>
</template>
