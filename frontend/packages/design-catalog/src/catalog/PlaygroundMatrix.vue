<script setup lang="ts">
import {
  computed,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
  type ObjectDirective,
} from "vue";

import {
  axisOptions,
  matrixAxes,
  matrixVariants,
  type ComponentContract,
  type Slots,
  type Values,
} from "../playground";
import type { PreviewEvent } from "../playgroundBridge";
import PlaygroundPreview from "./PlaygroundPreview.vue";

const props = defineProps<{
  contract: ComponentContract;
  frameUrl: string;
  values: Values;
  slots: Slots;
  liveFields: string[];
  axes: string[];
  filters: Values;
}>();
const emit = defineEmits<{
  axes: [string[]];
  filters: [Values];
  cell: [Values, Slots, string[]];
  evidence: [PreviewEvent];
}>();

const open = ref(false);
const page = ref(0);
const focused = ref("");
const fixed = shallowRef<{
  values: Values;
  slots: Slots;
  liveFields: string[];
}>();
const visible = shallowRef(new Set<string>());
const models = ref<Record<string, Values>>({});

const axes = computed(() => matrixAxes(props.contract));
const extraAxes = computed(() =>
  axes.value.filter(({ name }) => !props.axes.slice(0, 3).includes(name)),
);
const variants = computed(() =>
  matrixVariants(props.contract, props.axes, props.filters),
);
const allowed = computed(() =>
  variants.value.filter(({ exclusion }) => !exclusion),
);
const shared = computed(() => props.contract.matrix?.mode === "shared");
const sharedPageSize = 12;
const sharedVisible = computed(() =>
  allowed.value.slice(
    page.value * sharedPageSize,
    (page.value + 1) * sharedPageSize,
  ),
);
const sharedCells = computed(() =>
  sharedVisible.value.map(({ label, combination }) =>
    normalizeCell(label, combination),
  ),
);

const observer = new IntersectionObserver(
  (entries) => {
    const next = new Set(visible.value);
    for (const entry of entries) {
      const id = (entry.target as HTMLElement).dataset.variant;
      if (id) {
        if (entry.isIntersecting) {
          next.add(id);
        } else {
          next.delete(id);
        }
      }
    }
    visible.value = next;
  },
  { rootMargin: "240px" },
);
const vObserve: ObjectDirective<HTMLElement> = {
  mounted: (element) => observer.observe(element),
  unmounted: (element) => observer.unobserve(element),
};

function updateAxis(index: number, next: string) {
  const selected = [...props.axes];
  const existing = selected.indexOf(next);
  if (next) {
    if (existing >= 0 && existing !== index) {
      selected[existing] = selected[index] ?? "";
    }
    selected[index] = next;
  } else {
    selected.splice(index, 1);
  }
  emit("axes", selected.filter(Boolean));
}

function toggleExtra(name: string, enabled: boolean) {
  const next = enabled
    ? [...props.axes, name]
    : props.axes.filter((axis) => axis !== name);
  emit("axes", next.slice(0, 6));
}

function exchangeAxes() {
  const [first, second, ...rest] = props.axes;
  if (first && second) {
    emit("axes", [second, first, ...rest]);
  }
}

function toggleFilter(
  name: string,
  value: string | number | boolean | null,
  enabled: boolean,
) {
  const property = axes.value.find((property) => property.name === name);
  if (!property) {
    return;
  }
  const current = props.filters[name];
  const options = Array.isArray(current) ? current : axisOptions(property);
  const next = enabled
    ? [...options, value]
    : options.filter((option) => option !== value);
  emit("filters", { ...props.filters, [name]: next });
}

function isIncluded(name: string, value: unknown) {
  const values = props.filters[name];
  return !Array.isArray(values) || values.includes(value as never);
}

function normalizeCell(id: string, combination: Values) {
  return {
    id,
    values: {
      ...(fixed.value?.values ?? props.values),
      ...combination,
      ...models.value[id],
    },
    slots: fixed.value?.slots ?? props.slots,
  };
}

function updateModel(cell: string, name: string, value: unknown) {
  models.value[cell] = { ...models.value[cell], [name]: value } as Values;
}

function openCell(id: string, combination: Values) {
  const { values, slots } = normalizeCell(id, combination);
  const liveFields = (fixed.value?.liveFields ?? props.liveFields).filter(
    (name) => !Object.hasOwn(combination, name),
  );
  emit("cell", values, slots, [
    ...liveFields,
    ...Object.keys(models.value[id] ?? {}),
  ]);
}

function trackFocus() {
  setTimeout(() => {
    focused.value =
      document.activeElement?.closest<HTMLElement>("[data-variant]")?.dataset
        .variant ?? "";
  }, 0);
}

onScopeDispose(() => observer.disconnect());
watch(variants, () => {
  models.value = {};
  page.value = 0;
});
</script>

<template>
  <details
    class="catalog-disclosure"
    @toggle="open = ($event.target as HTMLDetailsElement).open"
  >
    <summary>Матрица вариантов</summary>
    <div
      v-if="open"
      class="playground-matrix"
      @focusin="trackFocus"
      @focusout="trackFocus"
    >
      <div class="playground-matrix__actions">
        <label
          v-for="(label, index) in ['Строки', 'Столбцы', 'Группы']"
          :key="label"
        >
          {{ label }}
          <select
            :aria-label="label"
            :value="props.axes[index] ?? ''"
            @change="
              updateAxis(index, ($event.target as HTMLSelectElement).value)
            "
          >
            <option value="">Не выбрано</option>
            <option v-for="axis in axes" :key="axis.name" :value="axis.name">
              {{ axis.name }}
            </option>
          </select>
        </label>
        <button
          type="button"
          :disabled="props.axes.length < 2"
          @click="exchangeAxes"
        >
          Поменять оси
        </button>
        <button
          type="button"
          @click="
            fixed = fixed
              ? undefined
              : {
                  values: { ...values },
                  slots: { ...slots },
                  liveFields: [...liveFields],
                }
          "
        >
          {{
            fixed
              ? "Брать общие параметры из эксперимента"
              : "Зафиксировать общие параметры"
          }}
        </button>
      </div>
      <details v-if="props.axes.length >= 3 && extraAxes.length">
        <summary>Дополнительные оси</summary>
        <div class="playground-matrix__actions">
          <label v-for="axis in extraAxes" :key="axis.name">
            <input
              type="checkbox"
              :checked="props.axes.includes(axis.name)"
              :disabled="
                props.axes.length >= 6 && !props.axes.includes(axis.name)
              "
              @change="
                toggleExtra(
                  axis.name,
                  ($event.target as HTMLInputElement).checked,
                )
              "
            />
            {{ axis.name }}
          </label>
        </div>
      </details>
      <div class="playground-matrix__actions">
        <fieldset
          v-for="axis in axes.filter((axis) => props.axes.includes(axis.name))"
          :key="axis.name"
        >
          <legend>{{ axis.name }}</legend>
          <label
            v-for="value in axisOptions(axis) as (string | number | boolean)[]"
            :key="String(value)"
          >
            <input
              type="checkbox"
              :checked="isIncluded(axis.name, value)"
              @change="
                toggleFilter(
                  axis.name,
                  value,
                  ($event.target as HTMLInputElement).checked,
                )
              "
            />
            {{ value }}
          </label>
        </fieldset>
      </div>
      <p role="status">
        Вариантов {{ allowed.length }} из {{ variants.length }}
      </p>
      <ul v-if="allowed.length < variants.length">
        <li
          v-for="variant in variants.filter(({ exclusion }) => exclusion)"
          :key="variant.label"
        >
          {{ variant.label }} · {{ variant.exclusion }}
        </li>
      </ul>
      <template v-if="shared">
        <div
          v-if="allowed.length > sharedPageSize"
          class="playground-matrix__actions"
        >
          <button type="button" :disabled="page === 0" @click="page--">
            Предыдущие варианты
          </button>
          <button
            type="button"
            :disabled="(page + 1) * sharedPageSize >= allowed.length"
            @click="page++"
          >
            Следующие варианты
          </button>
        </div>
        <div class="playground-matrix__actions">
          <button
            v-for="variant in sharedVisible"
            :key="variant.label"
            type="button"
            @click="openCell(variant.label, variant.combination)"
          >
            Открыть {{ variant.label }}
          </button>
        </div>
        <PlaygroundPreview
          v-if="sharedCells.length"
          class="playground-matrix__shared"
          :frame-url="frameUrl"
          :cells="sharedCells"
          title="Матрица вариантов"
          @model="updateModel"
          @evidence="emit('evidence', $event)"
        />
      </template>
      <div v-else class="playground-matrix__grid">
        <figure
          v-for="variant in allowed"
          :key="variant.label"
          v-observe
          :data-variant="variant.label"
        >
          <figcaption>{{ variant.label }}</figcaption>
          <button
            type="button"
            @click="openCell(variant.label, variant.combination)"
          >
            Открыть в Playground
          </button>
          <div class="playground-matrix__sample">
            <PlaygroundPreview
              v-if="visible.has(variant.label) || focused === variant.label"
              :frame-url="frameUrl"
              :cells="[normalizeCell(variant.label, variant.combination)]"
              :title="variant.label"
              @model="updateModel"
              @evidence="emit('evidence', $event)"
            />
          </div>
        </figure>
      </div>
    </div>
  </details>
</template>

<style lang="scss" scoped>
.playground-matrix {
  display: grid;
  gap: var(--space-toolbar);
  margin-block-start: var(--space-toolbar);

  &__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: start;
    gap: var(--space-control);
  }

  &__grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(18rem, 100%), 1fr));
    gap: var(--space-toolbar);
  }

  figure {
    min-inline-size: 0;
    margin: 0;
  }

  &__sample {
    min-block-size: 16rem;
  }

  iframe {
    display: block;
    inline-size: 100%;
    block-size: 16rem;
    border: 1px solid var(--line);
    border-radius: var(--panel-radius);
    background: var(--surface);
  }

  &__shared {
    block-size: min(60vh, 36rem);
  }
}
</style>
