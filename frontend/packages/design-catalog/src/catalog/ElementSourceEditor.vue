<script setup lang="ts">
import { computed, onScopeDispose, ref, shallowRef, watch } from "vue";

import { sendDraft } from "./sendDraft";
import type {
  ElementImpact,
  ElementRequest,
  ElementSource,
  SourceTarget,
} from "../authoring/element.mts";
import { spacingNames } from "../liveProtocol";

const props = defineProps<{
  target: SourceTarget;
  hasHtml: boolean;
}>();
const emit = defineEmits<{ task: [marker: string] }>();

const source = shallowRef<ElementSource>();
const draft = shallowRef<{ diff: string; expected: string }>();
const impact = shallowRef<ElementImpact>();
const notice = ref("");
const busy = ref(false);
const scope = ref<"state" | "instance">("state");
const property = ref<(typeof spacingNames)[number]>("padding-inline-start");
const token = ref("");
const captions = {
  "padding-inline-start": "Внутри · начало строки",
  "padding-inline-end": "Внутри · конец строки",
  "padding-block-start": "Внутри · начало блока",
  "padding-block-end": "Внутри · конец блока",
  "margin-inline-start": "Снаружи · начало строки",
  "margin-inline-end": "Снаружи · конец строки",
  "margin-block-start": "Снаружи · начало блока",
  "margin-block-end": "Снаружи · конец блока",
  gap: "Между элементами",
};
const editable = computed(() => source.value?.editable && props.hasHtml);
const controller = new AbortController();

async function submit<T>(request: ElementRequest): Promise<T | undefined> {
  if (busy.value) {
    return;
  }
  busy.value = true;
  notice.value = "";
  try {
    return await sendDraft<T>(request, controller.signal);
  } catch (error) {
    notice.value = error instanceof Error ? error.message : String(error);
  } finally {
    busy.value = false;
  }
}

async function read() {
  source.value = undefined;
  draft.value = undefined;
  const result = await submit<ElementSource>({
    ...props.target,
    operation: "read",
  });
  if (result) {
    source.value = result;
    scope.value = result.stateEntry ? "state" : "instance";
    token.value = "";
    impact.value = undefined;
  }
}

async function inspectToken() {
  impact.value = await submit<ElementImpact>({
    ...props.target,
    operation: "impact",
    token: token.value,
  });
}

async function change() {
  if (!source.value || !editable.value || !token.value) {
    return;
  }
  const request = {
    ...props.target,
    source: source.value.source,
    property: property.value,
    token: token.value,
    scope: scope.value,
  };
  if (!draft.value) {
    draft.value = await submit({ ...request, operation: "prepare" });
    return;
  }
  const result = await submit<{ path: string }>({
    ...request,
    operation: "write",
    expected: draft.value.expected,
  });
  draft.value = undefined;
  if (result) {
    source.value = undefined;
    notice.value =
      "Сохранено в " +
      result.path +
      ". Обновите привязку для следующей правки.";
  }
}

watch([scope, property, token], () => {
  draft.value = undefined;
  notice.value = "";
});
watch(token, () => {
  impact.value = undefined;
});
onScopeDispose(() => controller.abort());
</script>

<template>
  <details
    class="binding"
    @toggle="($event.target as HTMLDetailsElement).open && !source && read()"
  >
    <summary>Исходники и область правки</summary>
    <div class="binding__content">
      <template v-if="source">
        <p v-if="source.paths.html">
          <strong>HTML</strong> ·
          <code
            >{{ source.paths.html
            }}{{ source.html?.line ? ":" + source.html.line : "" }}</code
          >
          <code v-if="source.html?.fragment">{{ source.html.fragment }}</code>
          <span v-else
            >Связь только с макетом. Уникальный элемент не найден.</span
          >
        </p>
        <p v-else>У состояния нет HTML для этой фикстуры.</p>
        <p v-if="source.paths.implementation">
          <strong>Vue</strong> ·
          <code
            >{{ source.paths.implementation
            }}{{ source.vue ? ":" + source.vue.line : "" }}</code
          >
          <span v-if="source.vue"
            >Использование <code>&lt;{{ source.vue.tag }}&gt;</code></span
          >
          <span v-else
            >Связь с фреймом. Точное место использования не определено.</span
          >
        </p>
        <p v-if="source.styles.length">
          <strong>Подключённые стили</strong> · {{ source.styles.join(", ") }}
        </p>
        <details v-if="source.component">
          <summary>
            Весь компонент {{ source.component.name }} · импортов
            {{ source.component.usages.length }}
          </summary>
          <ul>
            <li v-for="file in source.component.usages" :key="file">
              <code>{{ file }}</code>
            </li>
          </ul>
        </details>
        <details v-if="source.states.length > 1">
          <summary>Состояния с общим HTML · {{ source.states.length }}</summary>
          <ul>
            <li v-for="id in source.states" :key="id">
              <code>{{ id }}</code>
            </li>
          </ul>
        </details>
        <fieldset :disabled="busy">
          <legend>
            {{ editable ? "Отступ в макете" : "Где используется отступ" }}
          </legend>
          <label v-if="editable"
            >Область
            <select v-model="scope" aria-label="Область правки">
              <option v-if="source.stateEntry" value="state">
                Открытие состояния {{ source.stateEntry }}
              </option>
              <option value="instance">
                Экземпляр во всех состояниях файла
              </option>
            </select>
          </label>
          <label v-if="editable"
            >Свойство
            <select v-model="property" aria-label="Свойство отступа">
              <option v-for="name in spacingNames" :key="name" :value="name">
                {{ captions[name] }} · {{ name }}
              </option>
            </select>
          </label>
          <label
            >Токен · базовое значение
            <select v-model="token" aria-label="Токен · базовое значение">
              <option disabled value="">Выберите отступ</option>
              <option
                v-for="item in source.tokens"
                :key="item.name"
                :value="item.name"
              >
                --{{ item.name }} · {{ item.value }}
              </option>
            </select>
          </label>
        </fieldset>
        <template v-if="editable">
          <p v-if="scope === 'state'">
            Правило действует для всех данных при открытии этой сцены, включая
            следующие действия в ней.
          </p>
          <p v-else>
            Правило действует при любом входе в этот HTML-файл. Существующие
            правила отдельных сцен могут иметь приоритет.
          </p>
          <p>
            Изменится только авторский HTML. Vue и общий токен останутся
            прежними.
          </p>
          <template v-if="draft">
            <p role="status">
              Новое правило для <code>{{ target.marker ?? target.id }}</code>
              <code>{{ property }}: var(--{{ token }})</code>
            </p>
            <pre tabindex="0" role="region" aria-label="Изменения в HTML">{{
              draft.diff
            }}</pre>
          </template>
          <div class="binding__actions">
            <button type="button" :disabled="busy || !token" @click="change">
              {{ draft ? "Применить к HTML" : "Показать изменение" }}
            </button>
            <button
              v-if="draft"
              type="button"
              :disabled="busy"
              @click="draft = undefined"
            >
              Отмена
            </button>
          </div>
        </template>
        <p v-else-if="source.editable">
          Для правки выберите этот элемент в HTML-превью или укажите его пару.
        </p>
        <p v-else>
          Автоправка доступна для уникального элемента авторского HTML с
          постоянным ID или маркером.
        </p>
        <button type="button" :disabled="!token || busy" @click="inspectToken">
          Где используется общий токен
        </button>
        <div v-if="impact">
          <p>
            <code>{{ source.tokenPath }}</code> ·
            {{ impact.applications.join(", ") }}
          </p>
          <p>
            Прямых файлов {{ impact.direct.length }} · Для проверки HTML
            {{ impact.html.length }} · Vue {{ impact.vue.length }}
          </p>
          <p v-if="impact.expanded">
            Список расширен из-за общих стилей или неполных связей. Проверьте
            видимость в самом кадре.
          </p>
          <ul>
            <li v-for="file in impact.direct" :key="file">
              <code>{{ file }}</code>
            </li>
          </ul>
        </div>
        <button
          v-if="target.marker"
          type="button"
          :disabled="busy"
          @click="emit('task', target.marker)"
        >
          Передать элемент в задачу
        </button>
      </template>
      <p role="status">{{ busy ? "Проверяем исходники…" : notice }}</p>
      <button v-if="!busy && notice" type="button" @click="read">
        Обновить привязку
      </button>
    </div>
  </details>
</template>

<style lang="scss" scoped>
.binding {
  padding-block-start: var(--space-control);
  border-block-start: 1px solid var(--line);

  &__content,
  fieldset,
  label {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-control);
  }

  &__content {
    padding-block-start: var(--space-control);
    justify-items: start;
  }

  fieldset {
    margin: 0;
    min-width: 0;
    max-width: 100%;
    padding: var(--space-control);
    border: 1px solid var(--line);
    border-radius: var(--panel-radius);
    grid-template-columns: repeat(auto-fit, minmax(min(14rem, 100%), 1fr));
    width: 100%;
  }

  select,
  button {
    font: inherit;
    border: 1px solid var(--line);
    color: var(--accent);
    border-radius: var(--panel-radius);
    background: var(--page);
    padding: var(--space-tight);
    min-width: 0;
    max-width: 100%;
  }

  button:disabled {
    color: var(--muted);
    cursor: default;
  }

  &__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-control);
  }
  code {
    overflow-wrap: anywhere;
  }
  p > code + code,
  p > code + span {
    display: block;
  }
  ul,
  pre {
    max-height: 16rem;
    max-width: 100%;
    overflow: auto;
    margin: 0;
    padding: var(--space-control);
    list-style-position: inside;
  }
  pre {
    background: var(--canvas);
    max-height: min(65dvh, 44rem);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
}
</style>
