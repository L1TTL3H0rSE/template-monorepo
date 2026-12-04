<script setup lang="ts">
import { Button } from "@starter/components";

import { characterProfileFrame } from "~/utils/designFrames";
import { useDesignMarkers } from "~/utils/designMarker";

const props = defineProps<{ error: string }>();
const emit = defineEmits<{ retry: [] }>();

const { vDesignFrame } = useDesignMarkers();
</script>

<template>
  <section
    v-design-frame:screen="{
      frame: characterProfileFrame(props.error ? 'page-error' : 'page-loading'),
    }"
  >
    <h1>Профиль персонажа</h1>
    <template v-if="props.error">
      <p role="alert">{{ props.error }}</p>
      <Button label="Повторить" variant="outlined" @click="emit('retry')" />
    </template>
    <p v-else role="status">Загружаем…</p>
  </section>
</template>
