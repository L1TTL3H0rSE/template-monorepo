<script setup lang="ts">
import { computed, ref } from "vue";

import type { TimelineResult } from "../timeline.mts";

const props = defineProps<{ timeline: TimelineResult }>();
const emit = defineEmits<{ close: [] }>();

const selected = ref(0);
const original = ref(false);
const sides = [
  { title: "HTML", run: props.timeline.sides.html },
  { title: "Vue", run: props.timeline.sides.vue },
];
const phases = computed(() => {
  const { html, vue } = props.timeline.sides;
  const track = html.frames.length > vue.frames.length ? html : vue;
  return track.frames.map(({ step, atMs, title, elapsedMs }, index) => ({
    step,
    atMs,
    title,
    elapsedMs,
    panels: sides.map(({ title, run }) => ({
      title,
      frame: run.frames[index],
    })),
  }));
});
const active = computed(() => phases.value[selected.value]!);
</script>

<template>
  <section class="timeline catalog-disclosure" aria-label="Сравнение перехода">
    <div class="timeline__header">
      <strong>{{ timeline.title }}</strong>
      <button
        type="button"
        :aria-pressed="original"
        @click="original = !original"
      >
        {{ original ? "Вписать в окно" : "Исходный размер" }}
      </button>
      <button type="button" @click="emit('close')">Закрыть переход</button>
    </div>
    <p>
      Время отсчитывается от шага. Обе стороны запущены отдельно с одинаковыми
      часами.
    </p>
    <p
      v-for="side in sides.filter((side) => side.run.failedStep)"
      :key="side.title"
      role="alert"
    >
      {{ side.title }} · остановка на шаге {{ side.run.failedStep }}. Следующие
      кадры недоступны.
    </p>
    <div class="timeline__strip" role="group" aria-label="Фазы перехода">
      <button
        v-for="(phase, index) in phases"
        :key="phase.step + '-' + phase.atMs"
        type="button"
        :aria-current="index === selected ? 'step' : undefined"
        @click="selected = index"
      >
        <span class="timeline__thumbs">
          <span v-for="panel in phase.panels" :key="panel.title">
            <img v-if="panel.frame" :src="panel.frame.screenshot" alt="" />
          </span>
        </span>
        <strong>{{ phase.title }}</strong>
        <span>Шаг {{ phase.step }} · +{{ phase.atMs }} мс</span>
      </button>
    </div>
    <strong>{{ active.title }} · с начала {{ active.elapsedMs }} мс</strong>
    <div class="timeline__panels">
      <figure v-for="panel in active.panels" :key="panel.title">
        <figcaption>
          <strong>{{ panel.title }}</strong>
          <template v-if="panel.frame">
            · Фокус <code>{{ panel.frame.focus }}</code> · Высота
            {{ panel.frame.height }} px
            <span v-if="panel.frame.busy">
              · В работе {{ panel.frame.busy }}</span
            >
            <span v-if="panel.frame.alerts">
              · Оповещения {{ panel.frame.alerts }}</span
            >
            <span v-if="panel.frame.dialogs">
              · Диалоги {{ panel.frame.dialogs }}</span
            >
            <span v-if="!panel.frame.controlled">
              · Время части анимаций не контролируется</span
            >
          </template>
          <template v-else> · Кадр недоступен</template>
        </figcaption>
        <div
          v-if="panel.frame"
          class="timeline__image"
          :data-original="original || undefined"
        >
          <img
            :src="panel.frame.screenshot"
            :alt="panel.title + ' · ' + active.title"
          />
        </div>
      </figure>
    </div>
  </section>
</template>

<style lang="scss" scoped>
.timeline {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-control);
  font-size: var(--caption-size);
  color: var(--muted);

  strong {
    color: var(--ink);
  }

  &__header {
    display: flex;
    align-items: center;
    gap: var(--space-control);
    flex-wrap: wrap;

    strong {
      margin-inline-end: auto;
      overflow-wrap: anywhere;
    }
  }

  button {
    color: var(--accent);
    background: var(--page);
    border: 1px solid var(--line);

    &:is([aria-current], [aria-pressed="true"]) {
      border-color: var(--accent);
      background: var(--accent-soft);
    }
  }

  &__strip {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(10rem, 1fr);
    overflow-x: auto;
    gap: var(--space-control);
    padding: var(--space-tight);

    button {
      display: grid;
      gap: var(--space-tight);
      align-content: space-between;
      text-align: start;
      white-space: normal;
      overflow-wrap: anywhere;
      padding: var(--space-control);
    }
  }

  &__panels,
  &__thumbs {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-control);
  }

  &__thumbs img {
    display: block;
    width: 100%;
    height: 3rem;
    object-fit: cover;
    object-position: top;
  }

  figure {
    display: grid;
    grid-row: span 2;
    grid-template-rows: subgrid;
    margin: 0;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  &__image {
    max-height: 60vh;
    overflow: auto;
    background: var(--canvas);
    border: 1px solid var(--line);
    border-radius: var(--panel-radius);

    img {
      display: block;
      margin-inline: auto;
    }

    &:not([data-original]) img {
      width: 100%;
      max-height: 55vh;
      object-fit: contain;
      object-position: top;
    }
  }
}
</style>
