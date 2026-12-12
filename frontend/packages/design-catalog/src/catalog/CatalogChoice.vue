<script setup lang="ts">
import { computed, ref, watch } from "vue";

import { sendDraft } from "./sendDraft";

const props = defineProps<{
  file: string;
  title: string;
  pendingKey: string;
}>();
const emit = defineEmits<{ done: [file: string] }>();

const reason = ref("");
const result = ref<{
  expected: string;
  files: string[];
  resources: string[];
  fixtures?: string[];
  diff: string;
}>();
const busy = ref(false);
const failure = ref("");

const data = computed(() => ({
  kind: "choice",
  file: props.file,
  reason: reason.value,
  title: props.title,
}));

async function submit() {
  const values = data.value;
  const expected = result.value?.expected;
  busy.value = true;
  failure.value = "";
  if (expected) {
    try {
      // Vite может перезагрузить страницу раньше ответа на запись publish.json.
      sessionStorage.setItem(
        props.pendingKey,
        JSON.stringify({
          title: values.title,
          entries: [values.file],
          choice: true,
        }),
      );
    } catch {
      /* Останется прямой переход после ответа сервера. */
    }
  }
  try {
    const output = await sendDraft<
      NonNullable<typeof result.value> | { file: string }
    >({ ...values, expected });
    if (expected) {
      if (!("file" in output) || output.file !== values.file) {
        throw new Error("Сервер не подтвердил выбор макета.");
      }
      emit("done", output.file);
    } else if (values === data.value && "expected" in output) {
      result.value = output;
    }
  } catch (error) {
    if (expected) {
      try {
        sessionStorage.removeItem(props.pendingKey);
      } catch {
        /* Хранилище отключено. */
      }
    }
    failure.value = error instanceof Error ? error.message : String(error);
    result.value = undefined;
  } finally {
    busy.value = false;
  }
}

watch(data, () => {
  result.value = undefined;
  failure.value = "";
});
</script>

<template>
  <form class="choice" @submit.prevent="submit">
    <strong>Эталон для реализации</strong>
    <code>{{ file }}</code>
    <p>
      Выбранный HTML попадёт в каталог проекта. Остальные варианты останутся
      черновиками. Размещение на сервере выполняется отдельно.
    </p>
    <label
      >Почему этот вариант?
      <input
        v-model.trim="reason"
        placeholder="Например, при редактировании видна остальная таблица"
        required
        maxlength="1500"
        :disabled="busy"
      />
    </label>
    <div v-if="result">
      <p>В публикации данного макета — {{ result.resources.join(", ") }}.</p>
      <p v-if="result.fixtures?.length">
        Общие данные — {{ result.fixtures.join(", ") }}.
      </p>
      <details>
        <summary>Изменения в проекте · {{ result.files.length }}</summary>
        <pre>{{ result.diff || "Без изменений" }}</pre>
      </details>
    </div>
    <p v-if="failure" role="alert">{{ failure }}</p>
    <button type="submit" :disabled="busy || !title.trim() || !reason">
      {{
        busy
          ? "Подождите…"
          : result
            ? "Сохранить в каталоге"
            : "Показать изменения"
      }}
    </button>
  </form>
</template>

<style scoped lang="scss">
.choice {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-tight);
  margin-block: 1rem;
  padding: 1rem;
  border: 1px solid var(--line);
  border-radius: 0.75rem;
  background: var(--surface);
  overflow-wrap: anywhere;
  label {
    font-weight: 600;
  }
  p,
  pre {
    color: var(--muted);
    font-size: var(--caption-size);
  }
  input {
    display: block;
    width: 100%;
    margin-top: 0.25rem;
    font: inherit;
    font-weight: 400;
    border: 1px solid var(--line);
    border-radius: 0.5rem;
    padding: 0.65rem;
  }
  summary {
    cursor: pointer;
    color: var(--accent);
  }
  pre {
    overflow: auto;
    max-height: 14rem;
  }
  [role="alert"] {
    color: var(--ink);
    font-weight: 600;
  }
  button[type="submit"] {
    justify-self: start;
    background: var(--accent);
    color: var(--surface);
    padding: 0.45rem 1rem;
    cursor: pointer;
    border: none;
    border-radius: 0.5rem;
  }
}
</style>
