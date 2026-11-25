<script lang="ts" setup>
import type { NuxtError } from "#app";
import ErrorScreen from "~/components/ErrorScreen.vue";

defineProps<{ error: NuxtError }>();
const config = useRuntimeConfig();
</script>

<template>
  <ErrorScreen
    :status-code="error.statusCode ?? 500"
    :project-url="config.public.opendesignProjectUrl"
    :go-home="() => clearError({ redirect: '/' })"
  />
</template>
