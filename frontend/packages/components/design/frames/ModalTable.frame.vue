<script setup lang="ts">
import { ref } from "vue";

import Button from "../../src/components/Button.vue";
import Modal from "../../src/components/Modal.vue";

defineProps<{ state: string }>();

const page = ref(1);
const selected = ref<number>();
const open = ref(false);

function choose(number: number) {
  page.value = number;
  selected.value = undefined;
}
</script>
<template>
  <div>
    <table>
      <caption>
        Записи
      </caption>
      <tbody>
        <tr v-for="id in [page * 2 - 1, page * 2]" :key="id">
          <td>
            <Button
              :label="'Запись ' + id"
              :aria-pressed="selected === id"
              @click="selected = id"
            />
          </td>
        </tr>
      </tbody>
    </table>
    <nav aria-label="Страницы">
      <Button
        v-for="n in 3"
        :key="n"
        variant="text"
        :aria-current="page === n ? 'page' : undefined"
        :label="'Страница ' + n"
        @click="choose(n)"
      />
    </nav>
    <p data-design-element="selection" role="status">
      {{ selected ? "Выбрана запись " + selected : "Выберите запись" }}
    </p>
    <Button label="Удалить" :disabled="!selected" @click="open = true" />
    <Modal v-model:open="open" :title="'Удалить запись ' + selected + '?'">
      <p>Проверьте выбранную запись.</p>
      <template #footer
        ><Button label="Отмена" @click="open = false"
      /></template>
    </Modal>
  </div>
</template>
