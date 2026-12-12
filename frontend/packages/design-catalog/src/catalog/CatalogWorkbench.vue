<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, ref } from "vue";

import type { BoardItem } from "./board";
import { stableStateId, type CatalogState } from "./states";
import type { Viewports } from "../viewports";

const Board = defineAsyncComponent(() => import("./CatalogBoard.vue"));
const Draft = __DESIGN_DEV__
  ? defineAsyncComponent(() => import("./CatalogDraft.vue"))
  : undefined;
const props = defineProps<{
  id: string;
  title: string;
  source?: string;
  states: CatalogState[];
  reference?: string;
  fixture?: string;
  variant?: string;
  hasVue: boolean;
  canCompare: boolean;
  projectRoot: string;
  width: number;
  height: number;
  profile?: string;
  viewports: Viewports;
  revision?: string;
  publishedRoot?: URL;
}>();
const emit = defineEmits<{ task: [card: BoardItem] }>();

const board = ref(new URLSearchParams(location.hash.slice(1)).has("board"));
const drafting = ref(false);
const pendingKey =
  "opendesign:new:" + __DESIGN_PROJECT__ + ":" + location.pathname;
const initial = ref<{ entries: string[]; title: string }>();

const currentId = computed(() => {
  const state = props.states.find((s) => s.file === props.id);
  return state ? stableStateId(state) : props.id;
});
const current = computed(() => ({
  id: currentId.value,
  width: props.width,
  height: props.height,
  profile: props.profile,
  fixture: props.fixture,
  variant: props.variant,
  revision: props.revision,
}));
const sides = computed<BoardItem["side"][]>(() =>
  props.hasVue ? (props.canCompare ? ["html", "vue"] : ["vue"]) : ["html"],
);

function start() {
  board.value = false;
  drafting.value = true;
}

function resume() {
  if (!Draft) {
    return;
  }
  try {
    const raw = sessionStorage.getItem(pendingKey);
    if (!raw) {
      return;
    }
    const result = JSON.parse(raw) as {
      title: string;
      entries: string[];
      choice?: boolean;
    };
    if (
      !result.entries?.length ||
      result.entries.some((id) => !props.states.some((s) => s.file === id))
    ) {
      return;
    }
    sessionStorage.removeItem(pendingKey);
    if (result.entries.length === 1) {
      const state = props.states.find((s) => s.file === result.entries[0])!;
      if (result.choice && !state.item.id.startsWith("published/")) {
        return;
      }
      location.hash = new URLSearchParams({
        frame: stableStateId(state),
      }).toString();
    } else {
      initial.value = result;
      board.value = true;
    }
  } catch {
    // В браузере с отключённым хранилищем созданный файл доступен в прототипах.
  }
}
function afterCreation(title: string, entries: string[]) {
  drafting.value = false;
  // Vite пересобирает виртуальный каталог после создания файлов.
  if (
    !entries.every((entry) =>
      props.states.some((state) => state.file === entry),
    )
  ) {
    location.reload();
    return;
  }
  initial.value = { title, entries };
  resume();
}

onMounted(resume);
</script>

<template>
  <div class="workbench">
    <button v-if="Draft" type="button" class="open-frame" @click="start">
      <svg aria-hidden="true" fill="none" viewBox="0 0 24 24">
        <path d="M12 5v14M5 12h14" /></svg
      >Новый макет
    </button>
    <button type="button" class="open-frame" @click="board = true">
      <svg aria-hidden="true" fill="none" viewBox="0 0 24 24">
        <rect x="3" y="4" width="8" height="16" rx="1.5" />
        <rect x="14" y="4" width="7" height="10" rx="1.5" /></svg
      >Доска
    </button>
    <Draft
      v-if="Draft && drafting"
      :from="source?.startsWith('prototypes/') ? source : undefined"
      :pending-key="pendingKey"
      @close="drafting = false"
      @created="afterCreation"
    />
    <Board
      v-if="board"
      :pending-key="pendingKey"
      :current="current"
      :current-title="title"
      :sides="sides"
      :states="states"
      :reference="reference"
      :project-root="projectRoot"
      :viewports="viewports"
      :initial="initial"
      :revision="revision"
      :published-root="publishedRoot"
      @create="start"
      @task="emit('task', $event)"
      @close="
        board = false;
        initial = undefined;
      "
    />
  </div>
</template>

<style scoped lang="scss">
.workbench {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-tight);
  button {
    cursor: pointer;
    gap: var(--space-tight);
    svg {
      width: 1rem;
      height: 1rem;
      stroke-width: 1.8;
    }
  }
}
</style>
