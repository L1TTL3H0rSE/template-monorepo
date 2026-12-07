<script setup lang="ts">
import { provide } from "vue";

import { designMarkersEnabled } from "#screens/ui/designMarker";
import { designToolsOptions } from "~/utils/designTools";

const designTools = designToolsOptions(
  useRuntimeConfig().public,
  import.meta.dev,
  import.meta.dev ? useRequestURL().origin : undefined,
);
provide(designMarkersEnabled, import.meta.dev || !!designTools);
</script>

<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
  <LazyDesignInspector v-if="designTools" :options="designTools" />
</template>
