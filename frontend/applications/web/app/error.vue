<script lang="ts" setup>
import { provide } from "vue";

import type { NuxtError } from "#app";
import ErrorScreen from "#screens/error/ErrorScreen.vue";
import { designMarkersEnabled } from "#screens/ui/designMarker";
import { designToolsOptions } from "~/utils/designTools";

defineProps<{ error: NuxtError }>();

const designTools = designToolsOptions(
  useRuntimeConfig().public,
  import.meta.dev,
  import.meta.dev ? useRequestURL().origin : undefined,
);
provide(designMarkersEnabled, import.meta.dev || !!designTools);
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
