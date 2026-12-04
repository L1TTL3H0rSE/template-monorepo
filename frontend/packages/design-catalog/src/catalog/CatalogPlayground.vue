<script setup lang="ts">
import { computed, ref, shallowRef, useId, watch } from "vue";

type Value = string | number | boolean;
type Values = Record<string, Value>;
type Slots = Record<string, string>;
type Property = {
  name: string;
  control?: {
    kind: "enum" | "boolean" | "string" | "number";
    options: (string | number)[];
    initial?: Value;
  };
};
type ComponentContract = {
  id: string;
  name: string;
  props: Property[];
  slots: { name: string; description: string; initial?: string }[];
  matrix?: {
    axes?: string[];
    excluded?: { match: Values; reason: string }[];
  };
};

const props = defineProps<{
  primitive: string;
  projectRoot: string;
  frameUrl: string;
}>();

const controlId = useId();

const contract = shallowRef<ComponentContract>();
const values = ref<Values>({});
const slots = ref<Slots>({});
const loading = ref(false);
const error = ref("");
const copyStatus = ref("");
const showControls = ref(false);
const showMatrix = ref(false);

const initialValues = computed<Values>(() =>
  Object.fromEntries(
    (contract.value?.props ?? []).flatMap(({ name, control }) =>
      control?.initial === undefined ? [] : [[name, control.initial]],
    ),
  ),
);
const initialSlots = computed<Slots>(() =>
  Object.fromEntries(
    (contract.value?.slots ?? []).flatMap(({ name, initial }) =>
      initial === undefined ? [] : [[name, initial]],
    ),
  ),
);
const controls = computed(() =>
  (contract.value?.props ?? []).filter(({ control }) => control),
);
const axes = computed(() => {
  const names = contract.value?.matrix?.axes ?? ["variant", "size", "color"];
  return names.flatMap((name) =>
    controls.value.filter(
      (property) => property.name === name && property.control?.kind === "enum",
    ),
  );
});
const variants = computed(() =>
  axes.value
    .reduce<Values[]>(
      (rows, { name, control }) =>
        rows.flatMap((row) =>
          control!.options.map((value) => ({ ...row, [name]: value })),
        ),
      [{}],
    )
    .map((combination) => ({
      combination,
      label: Object.values(combination).join(" · "),
      exclusion: contract.value?.matrix?.excluded?.find(({ match }) =>
        Object.entries(match).every(
          ([name, value]) => combination[name] === value,
        ),
      )?.reason,
    })),
);

const kebab = (name: string) =>
  name.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase();
const escapeAttribute = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

const snippet = computed(() => {
  const name = contract.value?.name;
  if (!name) {
    return "";
  }
  const attributes = Object.entries(values.value).map(([key, value]) =>
    typeof value === "string"
      ? `${kebab(key)}="${escapeAttribute(value)}"`
      : `:${kebab(key)}="${String(value)}"`,
  );
  const tag = [name, ...attributes].join(" ");
  const content = Object.entries(slots.value).map(
    ([slot, value]) =>
      `  <template #${slot}>{{ ${JSON.stringify(value).replace(/&/g, "\\u0026").replace(/</g, "\\u003c")} }}</template>`,
  );
  return content.length
    ? `<${tag}>\n${content.join("\n")}\n</${name}>`
    : `<${tag} />`;
});

function reset() {
  values.value = { ...initialValues.value };
  slots.value = { ...initialSlots.value };
  copyStatus.value = "";
}

function previewUrl(next: Values, slotValues: Slots): string {
  const url = new URL(props.frameUrl, window.location.href);
  url.searchParams.set("playground", "1");
  url.searchParams.set("props", JSON.stringify(next));
  url.searchParams.set("slots", JSON.stringify(slotValues));
  return url.href;
}

function readValue(event: Event, property: Property) {
  const input = event.target as HTMLInputElement;
  const control = property.control!;
  if (control.kind === "boolean") {
    values.value[property.name] = input.checked;
  } else if (control.kind === "enum") {
    const option = control.options[Number(input.value)];
    if (input.value !== "" && option !== undefined) {
      values.value[property.name] = option;
    } else {
      delete values.value[property.name];
    }
  } else if (control.kind === "number") {
    if (Number.isFinite(input.valueAsNumber)) {
      values.value[property.name] = input.valueAsNumber;
    } else {
      delete values.value[property.name];
    }
  } else {
    values.value[property.name] = input.value;
  }
  copyStatus.value = "";
}

function updateSlot(event: Event, name: string) {
  const input = event.target as HTMLInputElement;
  if (input.value) {
    slots.value[name] = input.value;
  } else {
    delete slots.value[name];
  }
  copyStatus.value = "";
}

function selectedOption(property: Property) {
  const value = values.value[property.name];
  return value === undefined
    ? ""
    : property.control?.options.indexOf(value as string | number);
}

async function copySnippet() {
  try {
    await navigator.clipboard.writeText(snippet.value);
    copyStatus.value = "Скопировано";
  } catch {
    copyStatus.value = "Выделите и скопируйте код вручную.";
  }
}

watch(
  () => [props.primitive, props.projectRoot],
  async (_, __, onCleanup) => {
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    loading.value = true;
    error.value = "";
    contract.value = undefined;
    try {
      const response = await fetch(
        new URL(
          props.projectRoot + "design-system/catalog.json",
          window.location.href,
        ),
        { signal: controller.signal },
      );
      if (!response.ok) {
        throw new Error(String(response.status));
      }
      const catalog: { components: ComponentContract[] } =
        await response.json();
      if (!controller.signal.aborted) {
        contract.value = catalog.components.find(
          ({ id, name }) => id === props.primitive || name === props.primitive,
        );
        if (!contract.value) {
          error.value = "Описание компонента не найдено.";
        }
        reset();
      }
    } catch {
      if (!controller.signal.aborted) {
        error.value = "Не удалось загрузить параметры компонента.";
      }
    } finally {
      if (!controller.signal.aborted) {
        loading.value = false;
      }
    }
  },
  { immediate: true },
);
</script>

<template>
  <div class="playground">
    <p v-if="loading" role="status">Загружаем параметры…</p>
    <p v-else-if="error" role="alert">{{ error }}</p>
    <template v-else-if="contract">
      <details
        @toggle="showControls = ($event.target as HTMLDetailsElement).open"
      >
        <summary>Параметры и код</summary>
        <div v-if="showControls" class="playground__body">
          <div class="playground__controls">
            <div
              v-for="property in controls"
              :key="property.name"
              class="playground__control"
            >
              <label :for="`${controlId}-${property.name}`">{{
                property.name
              }}</label>
              <select
                v-if="property.control?.kind === 'enum'"
                :id="`${controlId}-${property.name}`"
                :value="selectedOption(property)"
                @change="readValue($event, property)"
              >
                <option value="">По умолчанию</option>
                <option
                  v-for="(option, index) in property.control.options"
                  :key="option"
                  :value="index"
                >
                  {{ option }}
                </option>
              </select>
              <input
                v-else-if="property.control?.kind === 'boolean'"
                :id="`${controlId}-${property.name}`"
                :checked="values[property.name] === true"
                type="checkbox"
                @change="readValue($event, property)"
              />
              <input
                v-else
                :id="`${controlId}-${property.name}`"
                :value="String(values[property.name] ?? '')"
                :type="property.control?.kind === 'number' ? 'number' : 'text'"
                @input="readValue($event, property)"
              />
            </div>
            <label
              v-for="slot in contract.slots"
              :key="slot.name"
              :title="slot.description"
              class="playground__control"
            >
              <span>Слот {{ slot.name }}</span>
              <input
                :value="slots[slot.name] ?? ''"
                type="text"
                @input="updateSlot($event, slot.name)"
              />
            </label>
          </div>
          <iframe
            :src="previewUrl(values, slots)"
            :title="`Предпросмотр параметров: ${contract.name}`"
          />
          <div class="playground__actions">
            <button type="button" @click="copySnippet">Скопировать Vue</button>
            <button type="button" @click="reset">Сбросить параметры</button>
            <span role="status">{{ copyStatus }}</span>
          </div>
          <pre><code>{{ snippet }}</code></pre>
        </div>
      </details>
      <details
        v-if="axes.length"
        @toggle="showMatrix = ($event.target as HTMLDetailsElement).open"
      >
        <summary>Матрица вариантов</summary>
        <div v-if="showMatrix" class="playground__matrix">
          <figure v-for="variant in variants" :key="variant.label">
            <figcaption>{{ variant.label }}</figcaption>
            <p v-if="variant.exclusion">{{ variant.exclusion }}</p>
            <iframe
              v-else
              :src="
                previewUrl(
                  { ...initialValues, ...variant.combination },
                  initialSlots,
                )
              "
              :title="`${contract.name}: ${variant.label}`"
              loading="lazy"
            />
          </figure>
        </div>
      </details>
    </template>
  </div>
</template>

<style scoped>
.playground {
  display: grid;
  gap: var(--spacing-04);
}

.playground details {
  padding: var(--spacing-05);
  border: 1px solid var(--divider-default-color);
  border-radius: var(--radius-medium);
}

.playground summary {
  cursor: pointer;
}

.playground__body,
.playground__matrix {
  display: grid;
  gap: var(--spacing-05);
  margin-block-start: var(--spacing-05);
}

.playground__controls,
.playground__matrix {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(13rem, 100%), 1fr));
  gap: var(--spacing-05);
}

.playground__control {
  display: grid;
  gap: var(--spacing-02);
  align-content: start;
  min-inline-size: 0;
}

.playground__controls input:not([type="checkbox"]),
.playground__controls select {
  min-inline-size: 0;
  inline-size: 100%;
}

.playground iframe {
  inline-size: 100%;
  min-block-size: 14rem;
  border: 1px solid var(--divider-default-color);
  border-radius: var(--radius-medium);
  background: var(--background-light-color);
}

.playground figure,
.playground pre {
  margin: 0;
}

.playground figcaption,
.playground figure p {
  margin: 0 0 var(--spacing-03);
  font-size: var(--type-p-s-font-size);
}

.playground__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-04);
}

.playground pre {
  overflow-x: auto;
  padding: var(--spacing-05);
  background: var(--background-secondary-color);
}
</style>
