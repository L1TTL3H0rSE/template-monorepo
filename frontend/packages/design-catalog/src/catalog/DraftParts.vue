<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref } from "vue";

import { sendDraft } from "./sendDraft";
import type { CompositionPart } from "../authoring/layouts";
import type { CompositionLibrary } from "../authoring/library.mts";

const source = defineModel<string>("source", { required: true });
const parts = defineModel<CompositionPart[]>({ required: true });

const library = ref<CompositionLibrary>();
const query = ref("");
const selection = ref("");
const problem = ref("");
const controller = new AbortController();

const base = computed(() =>
  library.value?.entries.find((entry) => entry.file === source.value),
);
const options = computed(() => {
  const words = query.value.trim().toLowerCase().split(/\s+/u);
  return (
    library.value?.entries.flatMap(({ file, parts, frames }) =>
      parts.flatMap(({ part, label }) => {
        const id = file + "#" + part;
        const name = label + " · " + file.replace(/^prototypes\//u, "");
        const search = [name, id, ...frames].join(" ").toLowerCase();
        return words.every((word) => search.includes(word))
          ? [{ id, file, part, name }]
          : [];
      }),
    ) ?? []
  );
});
const selected = computed(() =>
  options.value.find((option) => option.id === selection.value),
);
const replaceable = computed(
  () =>
    base.value?.parts.some((item) => item.part === selected.value?.part) &&
    source.value !== selected.value?.file,
);

function add(append: boolean) {
  const part = selected.value;
  if (!part || parts.value.length >= 12) {
    return;
  }
  const keep = append
    ? parts.value
    : parts.value.filter((item) => item.append || item.part !== part.part);
  parts.value = [...keep, { file: part.file, part: part.part, append }];
}

onMounted(async () => {
  try {
    library.value = await sendDraft<CompositionLibrary>(
      { kind: "composition-library" },
      controller.signal,
    );
    if (!base.value) {
      source.value = library.value.entries[0]?.file ?? "";
    }
  } catch (error) {
    problem.value = error instanceof Error ? error.message : String(error);
  }
});
onScopeDispose(() => controller.abort());
</script>

<template>
  <div class="parts">
    <p v-if="problem" role="alert">{{ problem }}</p>
    <p v-else-if="!library" role="status">Ищем части макетов…</p>
    <template v-else-if="library.entries.length">
      <label
        >Основа макета
        <select v-model="source" required @change="parts = []">
          <option
            v-for="entry in library.entries"
            :key="entry.file"
            :value="entry.file"
          >
            {{ entry.file }}
          </option>
        </select>
      </label>
      <details v-if="base?.frames.length">
        <summary>
          Состояния Vue в этом макете · {{ base.frames.length }}
        </summary>
        <nav aria-label="Состояния основы">
          <a
            v-for="id in base.frames"
            :key="id"
            :href="'#frame=' + encodeURIComponent(id)"
            target="_blank"
            rel="noopener noreferrer"
            >{{ id }}</a
          >
        </nav>
      </details>
      <label
        >Поиск по названию, файлу или состоянию Vue
        <input v-model="query" type="search" placeholder="Например, фильтр" />
      </label>
      <label
        >Часть макета
        <select v-model="selection">
          <option value="">
            {{ options.length ? "Выберите часть" : "Нет совпадений" }}
          </option>
          <option v-for="option in options" :key="option.id" :value="option.id">
            {{ option.name }}
          </option>
        </select>
      </label>
      <div class="actions">
        <button
          type="button"
          class="open-frame"
          :disabled="!replaceable || parts.length >= 12"
          @click="add(false)"
        >
          Заменить в основе
        </button>
        <button
          type="button"
          class="open-frame"
          :disabled="!selected || parts.length >= 12"
          @click="add(true)"
        >
          Добавить в конец
        </button>
      </div>
      <small
        >Заменить можно одноимённую часть из другого макета. Копируем разметку с
        новыми идентификаторами для повторов. Стили и поведение берём из
        основы.</small
      >
      <ol v-if="parts.length">
        <li v-for="(item, index) in parts" :key="index">
          <span
            >{{ item.append ? "Добавить" : "Заменить" }} · {{ item.part
            }}<small>{{ item.file.replace(/^prototypes\//u, "") }}</small></span
          >
          <button
            type="button"
            class="open-frame"
            :aria-label="'Убрать часть ' + (index + 1)"
            @click="parts = parts.filter((_, i) => i !== index)"
          >
            Убрать
          </button>
        </li>
      </ol>
    </template>
    <p v-else>
      Пометьте части прототипа атрибутом <code>data-composition</code> или
      создайте три варианта редактирования.
    </p>
    <small v-if="library?.skipped.length"
      >Файлы больше 2 МиБ пропущены — {{ library.skipped.join(", ") }}.</small
    >
  </div>
</template>
<style scoped lang="scss">
details {
  min-width: 0;
  font-size: var(--caption-size);
}
summary {
  cursor: pointer;
  color: var(--accent);
}
nav {
  display: grid;
  max-height: 10rem;
  overflow: auto;
  margin-block-start: var(--space-tight);
  gap: var(--space-tight);
  overflow-wrap: anywhere;
}
li small {
  display: block;
}
.parts,
label,
ol {
  min-width: 0;
  display: grid;
  gap: var(--space-tight);
}
.parts {
  padding: var(--space-toolbar);
  border: 1px solid var(--line);
  border-radius: var(--panel-radius);
  font-size: 0.9rem;
  gap: var(--space-toolbar);
}
label {
  font-weight: 600;
}
select,
input {
  min-width: 0;
  width: 100%;
  color: var(--ink);
  font: inherit;
  font-weight: 400;
  background: var(--surface);
  padding: var(--space-control) var(--space-toolbar);
  border: 1px solid var(--line);
  border-radius: var(--panel-radius);
}
small,
p,
li {
  overflow-wrap: anywhere;
  margin: 0;
}
small {
  color: var(--muted);
  font-size: var(--caption-size);
}
.actions,
li {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-tight);
}
ol {
  padding: 0;
  margin: 0;
}
li {
  padding-top: var(--space-tight);
  border-top: 1px solid var(--line);
  span {
    flex: 1;
    min-width: 8rem;
  }
}
button:disabled {
  opacity: 0.55;
}
</style>
