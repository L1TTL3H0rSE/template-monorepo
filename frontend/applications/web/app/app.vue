<script setup lang="ts">
import { provide } from "vue";

import { designMarkersEnabled } from "~/utils/designMarker";
import { designToolsOptions } from "~/utils/designTools";

const designTools = designToolsOptions(
  useRuntimeConfig().public,
  import.meta.dev,
);
provide(designMarkersEnabled, import.meta.dev || !!designTools);
</script>

<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
  <LazyDesignInspector v-if="designTools" :options="designTools" />
</template>
