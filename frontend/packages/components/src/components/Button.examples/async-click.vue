<script setup lang="ts">
import { Button } from "@starter/components";

function save() {
  return new Promise<void>((resolve) => setTimeout(resolve, 1500));
}
</script>

<template>
  <Button label="Сохранить" :on-click="save" />
</template>
