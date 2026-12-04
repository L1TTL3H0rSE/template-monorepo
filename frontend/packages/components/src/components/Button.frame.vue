<script setup lang="ts">
import Button from "./Button.vue";

defineProps<{ state: string }>();
const sizes = ["small", "medium", "large"] as const;
const colors = [
  "primary",
  "secondary",
  "success",
  "warning",
  "error",
  "info",
] as const;
const variants = ["default", "outlined", "text", "icon"] as const;

const save = () => new Promise<void>((resolve) => setTimeout(resolve, 1500));
</script>

<template>
  <div class="samples">
    <template v-if="state === 'sizes'"
      ><Button v-for="size in sizes" :key="size" :size="size" :label="size"
    /></template>
    <template v-else-if="state === 'variants'"
      ><Button
        v-for="variant in variants"
        :key="variant"
        :variant="variant"
        :label="variant"
    /></template>
    <template v-else-if="state === 'colors'"
      ><Button
        v-for="color in colors"
        :key="color"
        :color="color"
        :label="color"
    /></template>
    <template v-else-if="state === 'links'">
      <Button to="/characters" label="Персонажи" />
      <Button href="https://example.com" label="Внешняя ссылка" />
      <Button to="/characters" disabled label="Недоступная ссылка" />
    </template>
    <Button
      v-else-if="state === 'async-click'"
      label="Сохранить"
      :on-click="save"
    />
    <Button
      v-else
      label="Действие"
      :disabled="state === 'disabled'"
      :loading="state === 'loading'"
    />
  </div>
</template>
