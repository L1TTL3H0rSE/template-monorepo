<script setup lang="ts">
import { ref } from "vue";

import TextField from "../../src/components/TextField.vue";

const props = defineProps<{ state: string }>();
const sizes = ["small", "medium", "large"] as const;

const name = ref(props.state === "disabled" ? "Недоступно" : "");
const showFieldError = ref(props.state === "with-error");
</script>

<template>
  <div class="field-samples">
    <template v-if="state === 'sizes'"
      ><TextField
        v-for="size in sizes"
        :key="size"
        :size="size"
        :label="size"
        placeholder="Введите имя"
    /></template>
    <TextField
      v-else
      v-model="name"
      :label="
        state === 'required' || state === 'with-error' ? 'Имя' : 'Имя персонажа'
      "
      placeholder="Введите имя"
      :disabled="state === 'disabled'"
      :required="state === 'required' || state === 'with-error'"
      :hint="
        state === 'with-hint' || state === 'with-error'
          ? 'От 2 до 60 символов'
          : undefined
      "
      :error="showFieldError ? 'Минимум 2 символа' : undefined"
      @update:model-value="showFieldError = false"
    />
  </div>
</template>
