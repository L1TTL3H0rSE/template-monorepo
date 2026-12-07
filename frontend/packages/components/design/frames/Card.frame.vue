<script setup lang="ts">
import { ref } from "vue";

import Button from "../../src/components/Button.vue";
import Card from "../../src/components/Card.vue";

defineProps<{ state: string }>();

const count = ref(0);
</script>

<template>
  <div style="max-width: 420px">
    <Card
      title="Карточка персонажа"
      :variant="state === 'outlined' ? 'outlined' : 'elevated'"
    >
      <p>Содержимое карточки персонажа.</p>
      <p v-if="state === 'with-action'" role="status">Выполнено: {{ count }}</p>
      <template
        v-if="state === 'with-footer' || state === 'with-action'"
        #footer
      >
        <Button
          v-if="state === 'with-action'"
          label="Выполнить действие"
          @click="count++"
        />
        <span v-else>Обновлено сегодня</span>
      </template>
    </Card>
  </div>
</template>
