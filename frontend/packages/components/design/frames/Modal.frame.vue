<script setup lang="ts">
import { ref } from "vue";

import Button from "../../src/components/Button.vue";
import Modal from "../../src/components/Modal.vue";

defineProps<{ state: string }>();

const open = ref(true);
</script>

<template>
  <div>
    <Button label="Открыть" @click="open = true" />
    <Modal
      v-model:open="open"
      :size="state === 'large' ? 'large' : 'medium'"
      :close-on-backdrop="state !== 'persistent-backdrop'"
      :title="
        state === 'large' ? 'Редактирование анкеты' : 'Удалить персонажа?'
      "
    >
      <p>Действие необратимо.</p>
      <template #footer>
        <Button
          data-modal-initial-focus
          variant="text"
          color="secondary"
          label="Отмена"
          @click="open = false"
        />
        <Button color="error" label="Удалить" @click="open = false" />
      </template>
    </Modal>
  </div>
</template>
