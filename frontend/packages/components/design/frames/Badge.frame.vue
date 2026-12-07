<script setup lang="ts">
import Badge from "../../src/components/Badge.vue";

defineProps<{ state: string }>();
const tones = [
  "neutral",
  "primary",
  "success",
  "warning",
  "error",
  "info",
] as const;
</script>

<template>
  <div class="samples">
    <Badge
      v-for="tone in tones"
      :key="tone"
      :tone="tone"
      :subtle="state === 'subtle'"
      :label="tone"
    />
  </div>
</template>
