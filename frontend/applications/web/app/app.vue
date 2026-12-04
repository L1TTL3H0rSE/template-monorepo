<script setup lang="ts">
import { designToolsOptions } from "~/utils/designTools";

const designTools = designToolsOptions(
  useRuntimeConfig().public,
  import.meta.dev,
);
</script>

<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
  <LazyDesignInspector v-if="designTools" :options="designTools" />
</template>
