<script lang="ts" setup>
import { Button } from "@starter/components";
import { computed } from "vue";

import DesignLinks from "./DesignLinks.vue";

const props = defineProps<{
  statusCode: number;
  projectUrl?: string;
  goHome: () => unknown;
}>();

// Наружу показывается статус и общая формулировка. Текст внутренней ошибки не
// выводится: он адресован разработчику и часто содержит детали инфраструктуры.
const title = computed(() =>
  props.statusCode === 404 ? "Страница не найдена" : "Что-то пошло не так",
);
</script>

<template>
  <div class="error-page">
    <h1 class="error-page__code">{{ props.statusCode }}</h1>
    <p class="error-page__title">{{ title }}</p>
    <DesignLinks
      v-if="props.statusCode === 404 || props.statusCode === 500"
      :project-url="props.projectUrl"
      :files="[
        { label: 'Экран ошибки', file: 'screens/error/' + props.statusCode },
      ]"
    />
    <Button label="На главную" :on-click="props.goHome" />
  </div>
</template>

<style lang="scss" scoped>
.error-page {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-06);
  min-height: 100vh;
  text-align: center;

  &__code {
    margin: 0;
    color: var(--primary-main-color);
  }

  &__title {
    margin: 0;
    color: var(--text-secondary-color);
  }
}
</style>
