<script setup lang="ts">
import tokens from "@starter/components/design-tokens";

defineProps<{ state: string }>();

const scales = {
  Отступы: tokens.spacing,
  Радиусы: tokens.radii,
  Брейкпоинты: tokens.breakpoints,
  "Ширина диалогов": tokens.modalWidths,
  Слои: tokens.layers,
};
</script>

<template>
  <div v-if="state === 'colors'" class="token-sections">
    <section v-for="group in tokens.colors" :key="group.label">
      <h2>{{ group.label }}</h2>
      <div class="token-swatches">
        <div v-for="{ name, value } in group.colors" :key="name">
          <div
            class="token-swatch"
            :style="{
              background: value.startsWith('#')
                ? `var(--${name})`
                : `rgb(var(--${name}))`,
            }"
          />
          <code>--{{ name }}</code>
        </div>
      </div>
    </section>
  </div>
  <div v-else-if="state === 'spacings'" class="token-sections">
    <section v-for="(scale, label) in scales" :key="label">
      <h2>{{ label }}</h2>
      <div v-for="{ name, value } in scale" :key="name" class="token-scale">
        <code>--{{ name }}</code>
        <span>{{ value }}</span>
        <span
          v-if="name.startsWith('spacing')"
          aria-hidden="true"
          class="token-bar"
          :style="{ width: `var(--${name})` }"
        />
      </div>
    </section>
  </div>
  <div v-else-if="state === 'typography'" class="token-sections">
    <div v-for="(_, name) in tokens.typography" :key="name">
      <code>{{ name }}</code>
      <p class="token-sample" :style="tokens.typography[name]">
        Аа — Текст интерфейса
      </p>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.token-sections {
  display: grid;
  gap: var(--spacing-06);

  h2 {
    margin: 0 0 var(--spacing-04);
    font-size: var(--type-h-5-font-size);
  }
}

.token-swatches,
.token-scale {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-04);
}

.token-swatches > div {
  inline-size: 15rem;
}

.token-swatch {
  block-size: var(--spacing-11);
  border: 1px solid var(--divider-default-color);
  border-radius: var(--radius-medium);
}

.token-bar {
  max-width: 100%;
  block-size: var(--spacing-06);
  background: var(--primary-main-color);
}

.token-sample {
  margin: var(--spacing-04) 0;
}
</style>
