<script setup lang="ts">
import { onScopeDispose, ref, shallowRef, watch } from "vue";

import type { FixtureRequest } from "#opendesign-fixture-protocol";
import CharactersScreen from "#screens/characters/CharactersScreen.vue";
import { MockCharacterAdapter } from "~/adapters/mock/character-adapter";
import type { CharacterPage } from "~/contracts/character";

const props = defineProps<{ request: FixtureRequest }>();
const emit = defineEmits<{
  ready: [];
  selection: [selection: { search: string; page: number; open: boolean }];
}>();
const { selection, step } = props.request;
const adapter = new MockCharacterAdapter();
const search = ref(
  typeof selection.search === "string" ? selection.search : "",
);
const page = ref(
  typeof selection.page === "number" &&
    Number.isSafeInteger(selection.page) &&
    selection.page > 0
    ? selection.page
    : 1,
);
const open = ref(step === "create" || selection.open === true);
const name = ref("");
const result = shallowRef<CharacterPage>({ items: [], total: 0 });
const pending = ref(true);
const error = ref("");
const pageSize = 2;
let current: AbortController | undefined;
let disposed = false;

function updateSearch(value: string) {
  page.value = 1;
  search.value = value;
}

async function load() {
  if (disposed) {
    return;
  }
  current?.abort();
  const controller = new AbortController();
  current = controller;
  pending.value = true;
  error.value = "";
  try {
    const data = await adapter.search(
      {
        query: search.value,
        offset: (page.value - 1) * pageSize,
        limit: pageSize,
      },
      { signal: controller.signal },
    );
    if (!controller.signal.aborted) {
      result.value = data;
    }
  } catch {
    if (!controller.signal.aborted) {
      error.value = "Не удалось загрузить фикстуру.";
    }
  } finally {
    if (!controller.signal.aborted) {
      pending.value = false;
      emit("ready");
    }
  }
}

async function create() {
  if (!name.value.trim()) {
    return;
  }
  await adapter.create({ name: name.value.trim() });
  if (disposed) {
    return;
  }
  open.value = false;
  name.value = "";
  await load();
}

async function remove(id: string) {
  await adapter.remove(id);
  await load();
}

watch([search, page], load, { immediate: true });
watch([search, page, open], () =>
  emit("selection", {
    search: search.value,
    page: page.value,
    open: open.value,
  }),
);
onScopeDispose(() => {
  disposed = true;
  current?.abort();
});
</script>

<template>
  <CharactersScreen
    v-model:name="name"
    v-model:open="open"
    :search="search"
    :items="result.items"
    :pending="pending"
    :error="error"
    :page="page"
    :total-pages="Math.max(1, Math.ceil(result.total / pageSize))"
    :saving="false"
    @update:search="updateSearch"
    @previous="page--"
    @next="page++"
    @create="create"
    @remove="remove"
  />
</template>
