<script setup lang="ts">
import {
  computed,
  onMounted,
  onScopeDispose,
  ref,
  useTemplateRef,
  watch,
} from "vue";

import DraftParts from "./DraftParts.vue";
import { sendDraft } from "./sendDraft";
import {
  layouts,
  concepts,
  type CompositionPart,
  type Layout,
} from "../authoring/layouts";

interface Plan {
  expected: string;
  entries: string[];
  warning?: string;
  comparison?: string;
}

const props = defineProps<{ from?: string; pendingKey: string }>();
const emit = defineEmits<{
  close: [];
  created: [title: string, entries: string[]];
}>();

const dialog = useTemplateRef("draft");

const kind = ref<"screen" | "component">("screen");
const idea = ref<Layout | "alternatives" | "copy" | "compose">("alternatives");
const source = ref(props.from ?? "");
const parts = ref<CompositionPart[]>([]);
const confirmation = ref<Plan>();
const title = ref("");
const slug = ref("");
const brief = ref("");
const working = ref(false);
const error = ref("");
const saved = ref("");
const controller = new AbortController();
const choices = computed(() => [
  ...(props.from ? [{ value: "copy", name: "Копия текущего HTML" }] : []),
  { value: "alternatives", name: "Три варианта редактирования" },
  { value: "compose", name: "Собрать из частей макетов" },
  ...Object.entries(layouts).map(([value, name]) => ({ value, name })),
]);

const input = computed(() => {
  const value = idea.value;
  return {
    kind: "concept",
    title: title.value,
    slug: slug.value,
    component: kind.value === "component",
    brief: brief.value,
    from:
      value === "copy"
        ? props.from
        : value === "compose"
          ? source.value
          : undefined,
    parts: value === "compose" ? parts.value : undefined,
    layouts:
      value === "copy" || value === "compose"
        ? undefined
        : value === "alternatives"
          ? concepts
          : [value],
  };
});

async function create() {
  working.value = true;
  error.value = "";
  const plan = input.value;
  async function submit(expected?: string) {
    return sendDraft<Plan>(
      {
        ...plan,
        operation: expected ? "write" : "prepare",
        expected,
      },
      controller.signal,
    );
  }
  try {
    const preview = confirmation.value ?? (await submit());
    if (!preview.expected) {
      throw new Error("Сервер не подтвердил версию проекта.");
    }
    if (!confirmation.value && (preview.warning || preview.comparison)) {
      confirmation.value = preview;
      return;
    }
    try {
      sessionStorage.setItem(
        props.pendingKey,
        JSON.stringify({ title: title.value, entries: preview.entries }),
      );
    } catch {
      /* Прототип останется доступен в каталоге. */
    }
    const result = await submit(preview.expected);
    saved.value = result.entries[0]!;
    emit("created", title.value, result.entries);
  } catch (reason) {
    confirmation.value = undefined;
    try {
      sessionStorage.removeItem(props.pendingKey);
    } catch {
      /* Хранилище отключено. */
    }
    error.value = reason instanceof Error ? reason.message : String(reason);
  } finally {
    working.value = false;
  }
}

watch(input, () => {
  confirmation.value = undefined;
  error.value = "";
});

onMounted(() => dialog.value?.showModal());
onScopeDispose(() => controller.abort());
</script>

<template>
  <dialog
    ref="draft"
    class="draft"
    aria-labelledby="draft-title"
    @close="emit('close')"
  >
    <form @submit.prevent="create">
      <header>
        <h2 id="draft-title">Новый макет</h2>
        <button
          type="button"
          class="close"
          aria-label="Закрыть"
          @click="dialog?.close()"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24">
            <path d="M6 6l12 12M6 18 18 6" />
          </svg>
        </button>
      </header>
      <fieldset :disabled="working || !!saved">
        <legend>Что проектируем</legend>
        <label><input v-model="kind" type="radio" value="screen" />Экран</label>
        <label
          ><input
            v-model="kind"
            type="radio"
            value="component"
          />Компонент</label
        >
      </fieldset>
      <label
        >Название
        <input
          v-model.trim="title"
          required
          maxlength="200"
          placeholder="Например, каталог проектов"
          :disabled="working"
        />
      </label>
      <label
        >Имя папки
        <input
          v-model.trim="slug"
          required
          maxlength="64"
          pattern="[a-z0-9]+(?:\x2d[a-z0-9]+)*"
          title="Строчные латинские буквы, цифры и дефис"
          placeholder="projects"
          :disabled="working"
        />
      </label>
      <label
        >С чего начать
        <select v-model="idea" :disabled="working">
          <option
            v-for="choice in choices"
            :key="choice.value"
            :value="choice.value"
          >
            {{ choice.name }}
          </option>
        </select>
        <small v-if="idea === 'alternatives'"
          >Один список с поиском. Сравните форму в списке, боковую панель и
          диалог.</small
        >
        <small v-if="idea === 'copy'"
          >Копия исходника и его локальных ресурсов. Общие токены останутся
          подключёнными.</small
        >
      </label>
      <fieldset v-if="idea === 'compose'" class="assembly" :disabled="working">
        <legend>Библиотека композиций</legend>
        <DraftParts v-model="parts" v-model:source="source" />
      </fieldset>
      <label
        >Задача для дизайнера или агента
        <textarea
          v-model.trim="brief"
          :disabled="working"
          rows="3"
          maxlength="2000"
          placeholder="Что нужно проверить на макете?"
        />
        <small
          >Бриф сохранится в DECISION.md. Макет создаётся локально из выбранного
          образца.</small
        >
      </label>
      <section v-if="confirmation" role="status">
        <p v-if="confirmation.warning">{{ confirmation.warning }}</p>
        <details v-if="confirmation.comparison" open>
          <summary>Отличия от основы</summary>
          <pre tabindex="0">{{ confirmation.comparison }}</pre>
        </details>
        <small
          >Исходники останутся прежними. Изменения общей дизайн-системы появятся
          во всех копиях.</small
        >
      </section>
      <p v-if="error" role="alert">{{ error }}</p>
      <footer>
        <code>prototypes/{{ slug || "…" }}/</code>
        <button
          type="submit"
          class="open-frame"
          :disabled="
            working ||
            !!saved ||
            (idea === 'compose' && (!source || !parts.length))
          "
        >
          {{
            working
              ? "Создаём…"
              : confirmation
                ? "Создать копию"
                : idea === "compose"
                  ? "Посмотреть изменения"
                  : idea === "alternatives"
                    ? "Создать три макета"
                    : "Создать макет"
          }}
        </button>
      </footer>
    </form>
  </dialog>
</template>

<style scoped lang="scss">
.draft {
  width: min(32rem, calc(100vw - 2rem));
  padding: clamp(1rem, 3vw, 1.6rem);
  border: 1px solid var(--line);
  background: var(--surface);
  color: var(--ink);
  border-radius: 1rem;
  &::backdrop {
    background: rgb(26 21 41 / 34%);
  }
  form {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1rem;
  }
  fieldset.assembly {
    display: block;
    min-width: 0;
  }
  section {
    display: grid;
    gap: var(--space-tight);
    overflow-wrap: anywhere;
    min-width: 0;
    pre {
      max-height: 15rem;
      overflow: auto;
      font-size: var(--caption-size);
      white-space: pre-wrap;
    }
  }
  header,
  footer,
  fieldset {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--space-toolbar);
    justify-content: space-between;
  }
  label,
  legend {
    display: grid;
    gap: var(--space-tight);
    font-size: 0.9rem;
    font-weight: 600;
  }
  fieldset {
    margin: 0;
    padding: 0;
    border: 0;
    justify-content: start;
    legend {
      margin-bottom: 0.35rem;
      padding: 0;
    }
    label {
      display: flex;
      align-items: center;
      font-weight: 400;
    }
  }
  label :is(input:not([type="radio"]), select, textarea) {
    font: inherit;
    font-weight: 400;
    color: var(--ink);
    background: var(--surface);
    width: 100%;
    padding: var(--space-control) var(--space-toolbar);
    border: 1px solid var(--line);
    border-radius: var(--panel-radius);
  }
  small,
  code {
    font-size: var(--caption-size);
    color: var(--muted);
    font-weight: 400;
    overflow-wrap: anywhere;
  }
  .close {
    display: grid;
    padding: var(--space-control);
    border: 0;
    color: var(--ink);
    background: transparent;
  }
  .open-frame {
    color: var(--surface);
    background: var(--accent);
    margin-inline-start: auto;
  }
  button {
    cursor: pointer;
  }
  [role="alert"] {
    color: #983b26;
    overflow-wrap: anywhere;
  }
}
</style>
