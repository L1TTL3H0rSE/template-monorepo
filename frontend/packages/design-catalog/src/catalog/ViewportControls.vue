<script setup lang="ts">
import { computed, ref } from "vue";

import {
  exactSize,
  quickSizes,
  resolveSize,
  validSize,
  type Viewports,
} from "../viewports";

const props = defineProps<{ sizes: Viewports }>();
const device = defineModel<string>({ required: true });
const actual = defineModel<boolean>("actual", { required: true });

const notice = ref("");

const current = computed(() => resolveSize(props.sizes, device.value)!);

const selected = ref(current.value.boundary ? current.value.id : "");

const boundary = computed(
  () =>
    resolveSize(props.sizes, selected.value)?.boundary ??
    current.value.boundary,
);

function choose(value: string) {
  selected.value = value;
  device.value = value;
  notice.value = "";
}
function resize(width: number, height: number, keep = false) {
  if (!validSize({ width, height })) {
    notice.value = "Укажите целые размеры от 1 до 8192 px, до 16 Мп.";
    return;
  }
  if (!keep) {
    selected.value = "";
  }
  device.value = exactSize({ width, height });
  notice.value = "";
}
function change(event: Event, axis: "width" | "height") {
  const input = event.target as HTMLInputElement;
  const next = { ...current.value };
  next[axis] = input.valueAsNumber;
  resize(next.width, next.height);
  input.value = String(current.value[axis]);
}
</script>
<template>
  <div
    class="preview__devices viewport-controls"
    role="group"
    aria-label="Размер экрана"
  >
    <button
      v-for="size in quickSizes"
      :key="size.id"
      type="button"
      :aria-pressed="device === size.id"
      @click="choose(size.id)"
    >
      {{ size.label }} · {{ size.width }} px
    </button>
    <select
      aria-label="Размер проекта"
      :value="sizes.options.some((v) => v.id === device) ? device : ''"
      @change="choose(($event.target as HTMLSelectElement).value)"
    >
      <option disabled value="">Свои размеры</option>
      <option v-for="size in sizes.options" :key="size.id" :value="size.id">
        {{ size.label }} · {{ size.width }} × {{ size.height }}
      </option>
    </select>
    <div class="viewport-controls__size">
      <input
        type="number"
        aria-label="Ширина окна"
        :value="current.width"
        min="1"
        max="8192"
        @change="change($event, 'width')"
      />
      <button
        type="button"
        aria-label="Поменять ширину и высоту"
        title="Повернуть"
        @click="resize(current.height, current.width)"
      >
        ⇄
      </button>
      <input
        type="number"
        aria-label="Высота окна"
        :value="current.height"
        min="1"
        max="8192"
        @change="change($event, 'height')"
      />
    </div>
    <input
      type="range"
      min="1"
      :max="
        Math.min(
          Math.max(2560, current.width),
          Math.floor(16777216 / current.height),
        )
      "
      :value="current.width"
      aria-label="Изменить ширину окна"
      @input="
        resize(
          ($event.target as HTMLInputElement).valueAsNumber,
          current.height,
        )
      "
    />
    <button type="button" :aria-pressed="actual" @click="actual = !actual">
      {{ actual ? "Вписать" : "100%" }}
    </button>
    <div v-if="boundary" class="viewport-controls__size">
      <button
        v-for="(label, index) in ['До', 'На границе', 'После']"
        :key="label"
        type="button"
        :aria-pressed="current.width === boundary + index - 1"
        :disabled="boundary + index <= 1"
        @click="resize(boundary + index - 1, current.height, true)"
      >
        {{ label }} · {{ boundary + index - 1 }}
      </button>
    </div>
    <span v-if="notice" role="alert">{{ notice }}</span>
  </div>
</template>
<style lang="scss">
.viewport-controls {
  align-items: center;
  select {
    max-width: 100%;
  }
  input[type="range"] {
    width: 8rem;
    accent-color: var(--accent);
  }
  input[type="number"] {
    width: 5rem;
    min-height: 2rem;
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--space-tight);
    padding-inline: var(--space-tight);
    font: inherit;
  }
  &__size {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
  }
}
</style>
