<script lang="ts" setup>
// Разметка обёрнута в Teleport to="body": иначе overflow: hidden или transform
// родителя обрежет диалог, и его придётся «чинить» ростом z-index.
import { useId, useTemplateRef, watch } from "vue";

import { lockScroll, unlockScroll } from "../utils/dom";
import {
  dialogs,
  focusInside,
  setActive,
  tabbableElements,
} from "../utils/modalFocus";

export type ModalSize = "small" | "medium" | "large";

export type ModalProps = {
  title?: string;
  size?: ModalSize;
  closeOnBackdrop?: boolean;
};

defineOptions({ inheritAttrs: false });

const props = withDefaults(defineProps<ModalProps>(), {
  size: "medium",
  closeOnBackdrop: true,
});

const open = defineModel<boolean>("open", { default: false });

const dialogWindow = useTemplateRef<HTMLElement>("dialog-window");
const titleId = useId();

function close() {
  open.value = false;
}

watch(
  dialogWindow,
  (dialog, _, onCleanup) => {
    if (!dialog) {
      return;
    }

    const { ownerDocument } = dialog;
    const entry = { window: dialog, opener: ownerDocument.activeElement };
    setActive(dialogs.at(-1), false);
    dialogs.push(entry);
    lockScroll();
    focusInside(dialog);

    function onKeydown(event: KeyboardEvent) {
      if (event.defaultPrevented || dialogs.at(-1) !== entry) {
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        return;
      }
      if (event.key !== "Tab" || !dialogWindow.value) {
        return;
      }

      const activeDialog = dialogWindow.value;
      const controls = tabbableElements(activeDialog);
      const active = ownerDocument.activeElement;
      const edge = event.shiftKey ? controls[0] : controls.at(-1);
      if (
        !activeDialog.contains(active) ||
        active === activeDialog ||
        active === edge
      ) {
        event.preventDefault();
        const next = event.shiftKey ? controls.at(-1) : controls[0];
        (next ?? activeDialog).focus();
      }
    }

    ownerDocument.addEventListener("keydown", onKeydown);
    onCleanup(() => {
      ownerDocument.removeEventListener("keydown", onKeydown);
      const wasActive = dialogs.at(-1) === entry;
      dialogs.splice(dialogs.indexOf(entry), 1);
      unlockScroll();
      for (const other of dialogs) {
        if (dialog.contains(other.opener)) {
          other.opener = entry.opener;
        }
      }
      if (!wasActive) {
        return;
      }

      const next = dialogs.at(-1);
      setActive(next, true);
      const opener = entry.opener;
      if (
        opener instanceof HTMLElement &&
        opener.isConnected &&
        (!next || next.window.contains(opener))
      ) {
        opener.focus({ preventScroll: true });
      }
      if (next && !next.window.contains(ownerDocument.activeElement)) {
        focusInside(next.window);
      }
    });
  },
  { flush: "post" },
);
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="modal" :size="props.size">
      <button
        class="modal__backdrop"
        type="button"
        tabindex="-1"
        aria-hidden="true"
        :disabled="!props.closeOnBackdrop"
        @pointerdown.prevent
        @click="close"
      />
      <div
        ref="dialog-window"
        v-bind="$attrs"
        class="modal__window"
        role="dialog"
        aria-modal="true"
        :aria-label="props.title || (!$slots.header ? 'Диалог' : undefined)"
        :aria-labelledby="!props.title && $slots.header ? titleId : undefined"
        tabindex="-1"
      >
        <header v-if="props.title || $slots.header" class="modal__header">
          <div :id="titleId">
            <slot name="header">
              <h2 class="modal__title">{{ props.title }}</h2>
            </slot>
          </div>
          <button
            class="modal__close"
            type="button"
            aria-label="Закрыть"
            @click="close"
          >
            ×
          </button>
        </header>

        <div class="modal__body">
          <slot />
        </div>

        <footer v-if="$slots.footer" class="modal__footer">
          <slot name="footer" />
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<style lang="scss">
.modal {
  --modal-width: var(--modal-width-medium);

  position: fixed;
  inset: 0;
  z-index: $z-index-modal;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--spacing-06);

  &[inert] {
    z-index: $z-index-modal - 1;
  }

  &__backdrop {
    position: absolute;
    inset: 0;
    width: 100%;
    padding: 0;
    border: 0;
    background: var(--background-blackout-color);
    backdrop-filter: blur(2px);
  }

  &__window {
    position: relative;
    // У HTML-диалога и окна во Vue должна совпадать граница отрисовки
    // содержимого, в том числе при центрировании на половине пикселя.
    contain: paint;
    display: flex;
    flex-direction: column;
    gap: var(--spacing-06);

    width: 100%;
    max-width: var(--modal-width);
    max-height: 100%;
    overflow: auto;
    padding: var(--spacing-08);
    border-radius: $radius-large;
    background: var(--background-light-color);
    box-shadow: var(--shadow-04);
  }

  &__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--spacing-04);
  }

  &__title {
    margin: 0;
    @include typography(h-4);
  }

  &__close {
    padding: 0 var(--spacing-02);
    border: none;
    background: transparent;
    color: var(--text-secondary-color);
    font-size: var(--type-h-4-font-size);
    line-height: 1;
    cursor: pointer;

    &:focus-visible {
      @include focus-ring;
    }
  }

  &__body {
    display: flex;
    flex-direction: column;
    gap: var(--spacing-05);
  }

  &__footer {
    display: flex;
    justify-content: flex-end;
    gap: var(--spacing-04);
  }

  &[size="small"] {
    --modal-width: var(--modal-width-small);
  }
  &[size="large"] {
    --modal-width: var(--modal-width-large);
  }

  // На узком экране диалог занимает всю ширину: центрированное окно в 32rem на
  // телефоне превращается в поля по 4px.
  @media (max-width: $breakpoint-tablet) {
    padding: var(--spacing-04);

    .modal__window {
      --modal-width: 100%;
      padding: var(--spacing-06);
    }
  }
}
</style>
