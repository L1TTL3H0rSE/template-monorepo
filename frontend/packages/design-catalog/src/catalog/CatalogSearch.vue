<script setup lang="ts">
import { computed, onMounted, ref, useTemplateRef } from "vue";

import type { CatalogState } from "./states";

const props = defineProps<{
  states: CatalogState[];
  initialSearch: string;
}>();
const emit = defineEmits<{
  select: [state: CatalogState];
}>();

const input = useTemplateRef("input");
const results = useTemplateRef("results");

const query = ref(props.initialSearch);
const open = ref(Boolean(props.initialSearch));

const matches = computed(() => {
  const text = query.value.trim().toLowerCase();
  if (!text) {
    return [];
  }
  const words = text.split(/\s+/u);
  return props.states.filter((state) =>
    words.every((word) => state.terms.includes(word)),
  );
});

function select(match: CatalogState) {
  query.value = "";
  open.value = false;
  emit("select", match);
}

function leaveSearch(event: FocusEvent) {
  const search = event.currentTarget as HTMLElement;
  if (!search.contains(event.relatedTarget as Node | null)) {
    open.value = false;
  }
}

function handleKey(event: KeyboardEvent) {
  const target = event.target as HTMLElement;
  const fromInput = target === input.value;
  if (event.key === "Escape") {
    event.preventDefault();
    query.value = "";
    input.value?.focus();
    open.value = false;
    return;
  }
  if (!open.value || !query.value.trim() || !matches.value.length) {
    return;
  }
  if (event.key === "Enter" && fromInput) {
    event.preventDefault();
    select(matches.value[0]!);
  } else if (event.key === "ArrowDown") {
    event.preventDefault();
    const next = fromInput
      ? results.value?.firstElementChild
      : target.nextElementSibling;
    if (next instanceof HTMLElement) {
      next.focus();
    }
  } else if (event.key === "ArrowUp" && !fromInput) {
    event.preventDefault();
    const previous = target.previousElementSibling ?? input.value;
    if (previous instanceof HTMLElement) {
      previous.focus();
    }
  }
}

onMounted(() => {
  if (props.initialSearch) {
    input.value?.focus();
  }
});
</script>

<template>
  <div role="search" class="catalog-search" @focusout="leaveSearch">
    <input
      ref="input"
      v-model="query"
      type="search"
      placeholder="Поиск по состояниям"
      aria-label="Поиск по состояниям"
      autocomplete="off"
      aria-controls="state-results"
      @focus="open = true"
      @input="open = true"
      @keydown="handleKey"
    />
    <div v-show="open && query.trim()" class="catalog-search__results">
      <p role="status">
        {{
          matches.length
            ? `Найдено состояний: ${matches.length}`
            : "Состояний не найдено"
        }}
      </p>
      <div id="state-results" :key="query" ref="results">
        <button
          v-for="match in matches"
          :key="match.file"
          type="button"
          @keydown="handleKey"
          @mousedown.prevent
          @click="select(match)"
        >
          <small>{{ match.context }}</small>
          <span>{{ match.title }}</span>
        </button>
      </div>
    </div>
  </div>
</template>
