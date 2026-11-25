<script lang="ts" setup>
import type { NuxtError } from "#app";
import ErrorScreen from "~/components/ErrorScreen.vue";

defineProps<{ error: NuxtError }>();
</script>

<template>
  <div>
    <ErrorScreen
      :status-code="error.statusCode ?? 500"
      :go-home="() => clearError({ redirect: '/' })"
    />
    <DevOnly>
      <LazyDesignInspector
        v-if="error.statusCode === 404 || (error.statusCode ?? 500) === 500"
        :screen="`screens/error/${error.statusCode ?? 500}`"
      />
    </DevOnly>
  </div>
</template>
