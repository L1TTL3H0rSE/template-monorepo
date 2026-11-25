<script setup lang="ts">
import { useEventListener } from "@vueuse/core";
import { computed, ref, watchEffect } from "vue";

import { designFileUrl } from "~/utils/designFrames";

const props = defineProps<{ screen: string }>();
const setting = useRuntimeConfig().public.opendesignProjectUrl;
const project = typeof setting === "string" ? setting : undefined;
const picking = ref(false);
const dock = ref<HTMLElement>();

function frameUrl(frame: string) {
  return designFileUrl(project, `opendesign-build/v1/${frame}.html`);
}
const screenUrl = computed(() => frameUrl(props.screen));

function pick(event: MouseEvent | KeyboardEvent) {
  if (!picking.value || !(event.target instanceof Element)) {
    return;
  }
  if (event instanceof KeyboardEvent && event.key === "Escape") {
    event.preventDefault();
    event.stopImmediatePropagation();
    picking.value = false;
    return;
  }
  if (dock.value?.contains(event.target)) {
    return;
  }
  if (event instanceof KeyboardEvent && event.key !== "Enter") {
    return;
  }

  // Перехватываем и клик по вложенной кнопке: при инспекции карточки «Удалить»
  // должно открывать фрейм, сохраняя запись на странице.
  event.preventDefault();
  event.stopImmediatePropagation();
  const target = event.target.closest<HTMLElement>("[data-design-frame]");
  const modal = document.querySelector('[role="dialog"][aria-modal="true"]');
  if (!target?.dataset.designFrame || (modal && !modal.contains(target))) {
    return;
  }
  const url = frameUrl(target.dataset.designFrame);
  if (url) {
    window.open(url, "_blank", "noopener,noreferrer");
    picking.value = false;
  }
}

useEventListener(window, "click", pick, { capture: true });
useEventListener(window, "keydown", pick, { capture: true });
watchEffect((cleanup) => {
  if (picking.value) {
    document.documentElement.setAttribute("data-design-picking", "");
    cleanup(() =>
      document.documentElement.removeAttribute("data-design-picking"),
    );
  }
});
</script>

<template>
  <Teleport to="body">
    <nav
      v-if="screenUrl"
      ref="dock"
      class="design-inspector"
      aria-label="Инструменты OpenDesign"
    >
      <a
        :href="screenUrl"
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Открыть экран в OpenDesign"
        title="Открыть текущий экран в OpenDesign"
        @click="picking = false"
        >OpenDesign <span aria-hidden="true">↗</span></a
      >
      <button type="button" :aria-pressed="picking" @click="picking = !picking">
        {{ picking ? "Отменить выбор" : "Выбрать компонент" }}
      </button>
    </nav>
  </Teleport>
</template>

<style lang="scss" scoped>
.design-inspector {
  position: fixed;
  inset-inline-end: max(var(--spacing-05), env(safe-area-inset-right));
  bottom: max(var(--spacing-05), env(safe-area-inset-bottom));
  z-index: $z-index-popups;
  display: flex;
  align-items: center;
  gap: var(--spacing-01);
  padding: var(--spacing-02);
  border: 1px solid var(--divider-default-color);
  border-radius: $radius-large;
  background: var(--background-light-color);
  box-shadow: var(--shadow-02);
  @include typography(h-st-1);

  a,
  button {
    appearance: none;
    border: 0;
    padding: var(--spacing-04) var(--spacing-05);
    border-radius: $radius-medium;
    color: var(--text-primary-color);
    background: transparent;
    font: inherit;
    text-decoration: none;
    cursor: pointer;

    &:hover,
    &[aria-pressed="true"] {
      color: var(--primary-dark-color);
      background: var(--primary-light-color);
    }
    &:focus-visible {
      @include focus-ring;
    }
  }
  button {
    color: var(--text-secondary-color);
  }
}
:global([data-design-picking] [data-design-frame]) {
  outline: 1px dashed var(--primary-main-color);
  outline-offset: 2px;
}
:global([data-design-picking] [data-design-frame]:is(:hover, :focus-within)) {
  outline: 2px solid var(--primary-main-color);
}
:global([data-design-picking] [data-design-frame]),
:global([data-design-picking] [data-design-frame] *) {
  cursor: crosshair;
}
</style>
