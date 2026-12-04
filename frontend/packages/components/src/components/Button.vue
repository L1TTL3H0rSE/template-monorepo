<script lang="ts" setup>
// Модификаторы — HTML-атрибуты (color/size/variant), а не классы
// button--primary. Значение приходит из props без конкатенации строк в :class,
// читается в DevTools как есть и стилизуется селектором [color="primary"].
// Элементы BEM при этом обычные: button__side.
//
// Пояснение стоит ЗДЕСЬ, а не комментарием в начале <template>: ведущий
// HTML-комментарий делает компонент multi-root, и атрибуты перестают попадать
// на корневой элемент (см. docs/PROJECT_MEMORY.md, MEM-012).
import type { Component, FunctionalComponent, StyleValue } from "vue";
import { computed, ref } from "vue";

import { useComponentsConfig } from "../composables/useComponentsConfig";
import { callMayBePromise } from "../utils/promises";

export type ButtonSize = "large" | "medium" | "small";
export type ButtonColor =
  "primary" | "secondary" | "error" | "warning" | "success" | "info";
export type ButtonVariant = "default" | "outlined" | "text" | "icon";
export type ButtonType = "submit" | "reset" | "button";

export type ButtonProps = {
  type?: ButtonType;
  to?: string;
  href?: string;
  disabled?: boolean;
  loading?: boolean;

  color?: ButtonColor;
  size?: ButtonSize;
  variant?: ButtonVariant;

  label?: string;
  title?: string;
  ariaLabel?: string;
  icon?: Component;
  sideIcon?: Component;
  sideAriaLabel?: string;

  onClick?: (event: MouseEvent) => unknown;
  onSideClick?: () => unknown;
};

defineOptions({ inheritAttrs: false });

const props = withDefaults(defineProps<ButtonProps>(), {
  color: "primary",
  size: "medium",
  variant: "default",
  type: "button",
});

const { linkComponent } = useComponentsConfig();

const localLoading = ref(false);

const isLoading = computed(() => props.loading || localLoading.value);

const buttonStyle = computed<StyleValue>(() => ({
  justifyContent: props.icon || props.sideIcon ? "space-between" : "center",
}));

// Иконка без подписи обязана нести доступное имя, иначе кнопка для скринридера
// безымянная. Берём явный ariaLabel, иначе title.
const accessibleLabel = computed(
  () =>
    props.ariaLabel ?? (!props.label && props.icon ? props.title : undefined),
);

const destination = computed(() => props.href ?? props.to);
const isLink = computed(() => destination.value !== undefined);
const blocked = computed(() => props.disabled || isLoading.value);
const hasSideAction = computed(() =>
  Boolean(props.sideIcon && props.onSideClick),
);

const useLinkComponent = computed(
  () =>
    props.href === undefined &&
    props.to?.startsWith("/") &&
    !props.to.startsWith("//") &&
    Boolean(linkComponent) &&
    !blocked.value,
);
const element = computed(() => {
  if (useLinkComponent.value) {
    return linkComponent;
  }
  return isLink.value ? "a" : "button";
});

const Ungrouped: FunctionalComponent = (_, { slots }) => slots.default?.()[0];

async function handleClick(event: MouseEvent) {
  if (blocked.value) {
    event.preventDefault();
    event.stopImmediatePropagation();
    return;
  }
  if (isLink.value) {
    return props.onClick?.(event);
  }

  await runAction(() => props.onClick?.(event));
}

async function runAction(action: () => unknown) {
  if (blocked.value) {
    return;
  }
  localLoading.value = true;
  try {
    await callMayBePromise(action);
  } finally {
    localLoading.value = false;
  }
}

async function handleSideClick() {
  if (props.onSideClick) {
    await runAction(props.onSideClick);
  }
}
</script>

<template>
  <component
    :is="hasSideAction ? 'div' : Ungrouped"
    v-bind="hasSideAction ? { class: 'button-group' } : {}"
  >
    <component
      :is="element"
      class="button"
      :type="isLink ? undefined : props.type"
      :disabled="isLink ? undefined : props.disabled"
      v-bind="{
        ...$attrs,
        ...(useLinkComponent
          ? { to: props.to }
          : { href: isLink && !blocked ? destination : undefined }),
      }"
      :role="isLink && blocked ? 'link' : undefined"
      :aria-disabled="isLink && blocked ? true : undefined"
      :color="props.color"
      :size="props.size"
      :variant="props.variant"
      :is-loading="isLoading || undefined"
      :title="props.title"
      :aria-label="accessibleLabel"
      :aria-busy="isLoading || undefined"
      :style="buttonStyle"
      @click.capture="handleClick"
    >
      <component
        :is="props.icon"
        v-if="props.icon"
        class="button__icon"
        aria-hidden="true"
      />
      <span v-if="props.label" class="button__label">{{ props.label }}</span>
      <slot name="side">
        <span
          v-if="props.sideIcon && !hasSideAction"
          class="button__side"
          aria-hidden="true"
        >
          <component :is="props.sideIcon" />
        </span>
      </slot>
      <span v-if="isLoading" class="button__loader" aria-hidden="true" />
    </component>
    <button
      v-if="hasSideAction"
      type="button"
      class="button button-group__side"
      :color="props.color"
      :size="props.size"
      :variant="props.variant"
      :disabled="props.disabled"
      :aria-disabled="isLoading || undefined"
      :aria-label="props.sideAriaLabel ?? 'Дополнительное действие'"
      @click="handleSideClick"
    >
      <component :is="props.sideIcon" aria-hidden="true" />
    </button>
  </component>
</template>

<style lang="scss">
// Миксин цветового состояния: три состояния одного акцента задаются один раз.
// Без него шесть цветов × три состояния = 18 рукописных блоков, которые
// расходятся при первой же правке.
@mixin accent-color-state($color-name, $default, $hover, $active, $text: null) {
  &[color="#{$color-name}"] {
    --button-accent-color: #{$default};

    @if $text {
      --button-text-color: #{$text};
    }

    // (hover: hover) — на тач-устройстве hover «залипает» после тапа.
    @media (hover: hover) {
      &:hover:not(:disabled, [aria-disabled="true"]) {
        --button-accent-color: #{$hover};
      }
    }
    &:active:not(:disabled, [aria-disabled="true"]) {
      --button-accent-color: #{$active};
    }
  }
}

@mixin button-size($size-name, $padding, $icon-size, $text-token) {
  &[size="#{$size-name}"] {
    --button-padding: #{$padding};
    --button-icon-size: #{$icon-size};

    .button__label {
      @include typography($text-token);
    }
  }
}

.button {
  // Локальные CSS-переменные — API стилей блока. Варианты переопределяют
  // переменные, а не дублируют весь набор свойств: правило написано один раз.
  --button-accent-color: var(--primary-main-color);
  --button-text-color: var(--text-light-color);
  --button-background-color: var(--button-accent-color);
  --button-border: none;
  --button-padding: var(--spacing-04) var(--spacing-06);
  --button-icon-size: 1.125rem;
  --button-gap: var(--spacing-04);

  position: relative;
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: var(--button-gap);

  padding: var(--button-padding);
  border: var(--button-border);
  border-radius: $radius-medium;
  color: var(--button-text-color);
  background-color: var(--button-background-color);
  cursor: pointer;
  text-decoration: none;
  -webkit-tap-highlight-color: transparent;
  transition:
    background-color var(--transition-fast) var(--transition-easing),
    color var(--transition-fast) var(--transition-easing);

  svg {
    width: var(--button-icon-size);
    height: var(--button-icon-size);
    color: var(--button-text-color);
    flex-shrink: 0;
  }

  // --- элементы ---

  &__label {
    margin: 0;
    color: inherit;
  }

  &__side {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    flex-grow: 1;
  }

  &__loader {
    --button-loader-size: 1rem;
    --button-loader-offset: calc(var(--button-loader-size) / -2);
    position: absolute;
    top: 50%;
    left: 50%;
    width: var(--button-loader-size);
    height: var(--button-loader-size);
    margin: var(--button-loader-offset) 0 0 var(--button-loader-offset);
    border: 2px solid currentcolor;
    border-right-color: transparent;
    border-radius: $radius-round;
    animation: button-spin 700ms linear infinite;
  }

  // --- варианты (атрибуты, не классы) ---

  &[variant="outlined"] {
    --button-border: solid 1px var(--button-accent-color);
    --button-background-color: transparent;
    --button-text-color: var(--button-accent-color);
  }
  &[variant="text"] {
    --button-background-color: transparent;
    --button-text-color: var(--button-accent-color);
  }
  &[variant="icon"] {
    --button-gap: 0;

    &[size="small"] {
      --button-padding: var(--spacing-03);
    }
    &[size="medium"],
    &[size="large"] {
      --button-padding: var(--spacing-04);
    }
  }

  @include button-size(
    "large",
    var(--spacing-04) var(--spacing-08),
    1.25rem,
    forms-button-l
  );
  @include button-size(
    "medium",
    var(--spacing-04) var(--spacing-06),
    1.125rem,
    forms-button-m
  );
  @include button-size(
    "small",
    var(--spacing-03) var(--spacing-05),
    1rem,
    forms-button-s
  );

  @include accent-color-state(
    "primary",
    var(--primary-main-color),
    color-mix(
      in srgb,
      var(--primary-main-color),
      var(--primary-hover-color) 45%
    ),
    var(--primary-active-color)
  );
  @include accent-color-state(
    "secondary",
    var(--secondary-light-color),
    var(--secondary-hover-color),
    var(--secondary-active-color),
    var(--text-primary-color)
  );
  @each $color in "error", "warning", "success", "info" {
    $emphasis: var(--#{$color}-emphasis-color);
    @include accent-color-state(
      $color,
      $emphasis,
      color-mix(in srgb, $emphasis, var(--text-light-color) 7%),
      color-mix(in srgb, $emphasis, var(--text-primary-color) 15%)
    );
  }

  // --- состояния ---

  &:focus-visible {
    @include focus-ring;
  }

  &:disabled,
  &[aria-disabled="true"] {
    --button-text-color: var(--text-disabled-color);
    --button-accent-color: var(--disabled-background-color);
    --button-border: none;
    cursor: default;
  }

  // Содержимое прячется, а не размонтируется: ширина кнопки не прыгает при
  // включении загрузки.
  &[is-loading] {
    .button__icon,
    .button__label,
    .button__side {
      opacity: 0;
    }
  }
}

.button-group {
  display: inline-flex;

  &__side {
    margin-inline-start: var(--spacing-02);
  }
}

@keyframes button-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
