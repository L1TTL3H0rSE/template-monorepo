<script setup lang="ts">
import { Button } from "@starter/components";

import { useDesignMarkers } from "../../ui/designMarker";

const props = defineProps<{ error: string; screen?: string }>();
const emit = defineEmits<{ retry: [] }>();

const { vDesignFrame } = useDesignMarkers();
</script>

<template>
  <section
    v-design-frame:screen="{
      frame: props.screen,
    }"
    class="character-profile-pending"
  >
    <h1>Профиль персонажа</h1>
    <template v-if="props.error">
      <p role="alert">{{ props.error }}</p>
      <Button label="Повторить" variant="outlined" @click="emit('retry')" />
    </template>
    <p v-else role="status">Загружаем…</p>
  </section>
</template>

<style scoped lang="scss">
.character-profile-pending {
  max-width: 65rem;
  margin-inline: auto;
}
</style>
