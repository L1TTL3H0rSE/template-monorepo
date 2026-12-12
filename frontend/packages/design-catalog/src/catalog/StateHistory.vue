<script setup lang="ts">
import { onMounted, onScopeDispose, shallowRef } from "vue";

import { stateHistory } from "./stateHistory";
import type { CatalogState } from "./states";

const props = defineProps<{
  root: URL;
  revision: string;
  missing: string;
  states: CatalogState[];
}>();

const history = shallowRef<ReturnType<typeof stateHistory>>();
const controller = new AbortController();
onScopeDispose(() => controller.abort());
onMounted(async () => {
  const url = new URL(
    "rev/" + props.revision + "/__design_snapshot.json",
    props.root,
  );
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (response.ok) {
      const snapshot = await response.json();
      history.value = stateHistory(
        snapshot.migrations,
        props.missing,
        props.states,
        props.root,
        location.hash,
      );
    }
  } catch {
    // У старых публикаций может не быть снимка каталога.
  }
});
</script>

<template>
  <section v-if="history" aria-label="История состояния">
    <p>{{ history.reason }}</p>
    <a :href="history.original">Открыть в исходной ревизии</a>
    <template v-if="history.targets.length">
      <p>Выберите новое состояние. Обсуждение останется в исходной ревизии.</p>
      <ul>
        <li v-for="target in history.targets" :key="target.id">
          <a :href="target.href">{{ target.label }}</a>
        </li>
      </ul>
    </template>
  </section>
</template>
