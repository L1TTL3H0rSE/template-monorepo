<script lang="ts" setup>
import type { NuxtError } from "#app";
import ErrorScreen from "~/components/ErrorScreen.vue";
import { designToolsOptions } from "~/utils/designTools";

defineProps<{ error: NuxtError }>();

const designTools = designToolsOptions(
  useRuntimeConfig().public,
  import.meta.dev,
);
</script>

<template>
  <div>
    <ErrorScreen
      :status-code="error.statusCode ?? 500"
      :go-home="() => clearError({ redirect: '/' })"
    />
    <LazyDesignInspector v-if="designTools" :options="designTools" />
  </div>
</template>
