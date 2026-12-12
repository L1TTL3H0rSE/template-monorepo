<script setup lang="ts">
import { computed, onScopeDispose, ref, shallowRef, watch } from "vue";

import CatalogViewport from "./CatalogViewport.vue";
import { sendDraft } from "./sendDraft";
import { stableStateId, type CatalogState } from "./states";
import type { TokenRequest, TokenResult } from "../authoring/token.mts";
import type { CaptureProfile } from "../profiles";
import type { TokenValue } from "../token-values.mts";
import type { Viewport } from "../viewports";

type Draft = Extract<TokenResult, { operation: "prepare" }>;

const props = defineProps<{
  frame: string;
  htmlSource?: string;
  vueSource?: string;
  viewport: Viewport & { profile?: CaptureProfile };
  states?: CatalogState[];
  sandboxHtml?: boolean;
}>();
const emit = defineEmits<{ choose: [state: CatalogState] }>();

const records =
  shallowRef<Extract<TokenResult, { operation: "list" }>["values"]>();
const draft = shallowRef<Draft>();
const open = ref(false);
const busy = ref(false);
const error = ref("");
const note = ref("");
const confirmed = ref(false);
const name = ref("");
const target = ref("");
const value = ref("");
const mode = ref<"literal" | "alias" | "inherit">("literal");
const chosenScale = ref<boolean>();

const controller = new AbortController();
const groups = computed(() => {
  const groups = new Map<string, TokenValue[]>();
  for (const token of records.value?.base ?? []) {
    const members = groups.get(token.group) ?? [];
    members.push(token);
    groups.set(token.group, members);
  }
  for (const list of groups.values()) {
    if (list[0]?.kind === "spacing") {
      list.sort((a, b) => a.name.localeCompare(b.name));
    }
  }
  return groups;
});
const selected = computed(() =>
  records.value?.base.find((t) => t.name === name.value),
);
const axis = computed(() =>
  selected.value?.kind === "spacing" ? "density" : "theme",
);
const options = computed(() =>
  records.value?.variants.filter((v) => v.axis === axis.value),
);
const variant = computed(() =>
  options.value?.find((v) => v.id === target.value),
);
const tokens = computed(
  () => variant.value?.tokens ?? records.value?.base ?? [],
);
const current = computed(() => tokens.value.find((t) => t.name === name.value));
const aliases = computed(() =>
  tokens.value.filter(
    (t) => t.name !== name.value && t.kind === current.value?.kind,
  ),
);
const saved = computed(
  () => current.value && variant.value?.overrides.includes(current.value.path),
);
const pending = computed(() =>
  draft.value?.updated.find((t) => t.name === name.value),
);
const panes = computed(() =>
  [
    { label: "HTML", src: props.htmlSource },
    { label: "Vue", src: props.vueSource },
  ].filter((pane) => pane.src !== undefined),
);
const actual = computed({
  get: () => chosenScale.value ?? props.frame.startsWith("components/"),
  set: (value: boolean) => {
    chosenScale.value = value;
  },
});
const profile = computed<CaptureProfile>(() => ({
  id: "token-preview",
  label: "Проба токена",
  ...props.viewport.profile,
  [axis.value]: draft.value?.change.variant?.id,
}));
const overrides = computed(() => {
  const values = (tokens?: TokenValue[]) =>
    Object.fromEntries((tokens ?? []).map((t) => [t.name, t.css]));
  return {
    previous: values(draft.value?.previous),
    updated: values(draft.value?.updated),
  };
});
const frames = computed(() => {
  const affected = new Set(draft.value?.impact.frames);
  return (
    props.states?.filter(
      (s) => affected.has(stableStateId(s)) || affected.has(s.file),
    ) ?? []
  );
});

function toggle(event: Event) {
  open.value = (event.target as HTMLDetailsElement).open;
  if (open.value && !records.value) {
    void run("list");
  }
}

function send(request: TokenRequest) {
  return sendDraft<TokenResult>(
    { kind: "token", ...request },
    controller.signal,
  );
}

async function run(operation: TokenRequest["operation"]) {
  if (busy.value) {
    return;
  }
  busy.value = true;
  error.value = "";
  note.value = "";
  try {
    if (operation === "write") {
      const prepared = draft.value;
      if (!confirmed.value || !prepared) {
        return;
      }
      await send({
        operation,
        ...prepared.change,
        expected: prepared.expected,
        shared: true,
      });
      draft.value = undefined;
      records.value = undefined;
    }
    if (operation === "prepare") {
      draft.value = undefined;
      const result = await send({
        operation,
        name: name.value,
        value: value.value,
        variant: variant.value && { axis: axis.value, id: variant.value.id },
      });
      if (result.operation === "prepare") {
        draft.value = result;
      }
    } else {
      const result = await send({ operation: "list" });
      if (result.operation === "list") {
        records.value = result.values;
        if (operation === "write") {
          note.value = "Токен записан. Витрина обновится после генерации.";
        }
      }
    }
  } catch (reason) {
    if (!controller.signal.aborted) {
      draft.value = undefined;
      error.value = reason instanceof Error ? reason.message : String(reason);
    }
  } finally {
    busy.value = false;
  }
}

watch(name, () => {
  const id = props.viewport.profile?.[axis.value];
  target.value = options.value?.find((v) => v.id === id)?.id ?? "";
});
watch(current, (token) => {
  mode.value = token?.alias ? "alias" : "literal";
  value.value = token?.alias ? "--" + token.alias : (token?.value ?? "");
});
watch(mode, (kind) => {
  const alias = current.value?.alias;
  value.value =
    kind === "inherit"
      ? "inherit"
      : kind === "alias"
        ? alias
          ? "--" + alias
          : ""
        : (current.value?.value ?? "");
});
watch([name, target, value, mode], () => {
  draft.value = undefined;
  error.value = "";
  if (!busy.value) {
    note.value = "";
  }
});
watch([draft, open, panes, () => props.viewport], () => {
  confirmed.value = false;
});
onScopeDispose(() => controller.abort());
</script>

<template>
  <details class="catalog-disclosure token-edit" @toggle="toggle">
    <summary>Общие токены · цвет и отступы</summary>
    <div v-if="open" class="token-edit__body" :aria-busy="busy">
      <fieldset v-if="records" class="detail__controls" :disabled="busy">
        <label
          >Токен
          <select v-model="name">
            <option disabled value="">Выберите токен</option>
            <optgroup
              v-for="[group, items] of groups"
              :key="group"
              :label="group"
            >
              <option
                v-for="token of items"
                :key="token.name"
                :value="token.name"
              >
                --{{ token.name }}
              </option>
            </optgroup>
          </select>
        </label>
        <template v-if="current">
          <label
            >{{ axis === "density" ? "Плотность" : "Тема" }}
            <select v-model="target">
              <option value="">Базовое значение</option>
              <option v-for="v of options" :key="v.id" :value="v.id">
                {{ v.id }}
              </option>
            </select>
          </label>
          <label
            >Способ
            <select v-model="mode">
              <option value="literal">Значение</option>
              <option value="alias" :disabled="!aliases.length">
                Ссылка на токен
              </option>
              <option v-if="saved" value="inherit">Вернуть базовое</option>
            </select>
          </label>
          <label v-if="mode === 'alias'"
            >Источник
            <select v-model="value">
              <option value="" disabled>Выберите источник</option>
              <option v-for="t of aliases" :key="t.name" :value="'--' + t.name">
                --{{ t.name }} · {{ t.value }}
              </option>
            </select>
          </label>
          <label v-if="mode === 'literal'">
            {{ axis === "density" ? "Отступ" : "Цвет" }}
            <input
              v-model.trim="value"
              type="text"
              :placeholder="
                axis === 'density' ? '0.5rem или 8px' : '#RRGGBB или #RRGGBBAA'
              "
              maxlength="128"
            />
          </label>
          <button
            type="button"
            class="open-frame"
            :disabled="!value"
            @click="run('prepare')"
          >
            Показать изменения
          </button>
        </template>
      </fieldset>
      <p v-if="current" class="token-edit__value">
        <span
          v-if="axis === 'theme'"
          :style="{ backgroundColor: current.value }"
        ></span>
        Сейчас {{ current.value }}
        <template v-if="pending">
          →
          <span
            v-if="axis === 'theme'"
            :style="{ backgroundColor: pending.value }"
          ></span>
          {{ pending.value }}
        </template>
      </p>
      <p v-if="busy" role="status">Обрабатываем токены…</p>
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-if="note" role="status">{{ note }}</p>
      <template v-if="draft">
        <p>
          Проверить {{ draft.impact.html.length }} HTML и
          {{ draft.impact.vue.length }} Vue.
          <template v-if="draft.impact.expanded"
            >Список включает косвенные зависимости.</template
          >
          <template v-if="draft.impact.applications.length">
            Приложения — {{ draft.impact.applications.join(", ") }}.
          </template>
        </p>
        <div v-if="frames.length" class="detail__controls">
          <label
            >Кадр для сравнения
            <select
              :value="frame"
              @change="
                emit(
                  'choose',
                  frames.find(
                    (state) =>
                      stableStateId(state) ===
                      ($event.target as HTMLSelectElement).value,
                  )!,
                )
              "
            >
              <option
                v-if="!frames.some((s) => stableStateId(s) === frame)"
                disabled
                :value="frame"
              >
                Текущий кадр
              </option>
              <option
                v-for="row of frames"
                :key="row.file"
                :value="stableStateId(row)"
              >
                {{ row.context }} · {{ row.title }}
              </option>
            </select>
          </label>
        </div>
        <p v-else>{{ frame }}</p>
        <div class="detail__controls">
          <label><input v-model="actual" type="checkbox" /> Масштаб 100%</label>
          <span>{{ viewport.width }} × {{ viewport.height }}</span>
        </div>
        <div
          v-for="pane of panes"
          :key="pane.label + pane.src + draft.expected"
          class="token-edit__pair"
        >
          <div
            v-for="version in ['previous', 'updated'] as const"
            :key="version"
          >
            <strong
              >{{ pane.label }} ·
              {{ version === "previous" ? "До" : "После" }}</strong
            >
            <CatalogViewport
              v-if="pane.src"
              :src="pane.src"
              :title="
                pane.label +
                (version === 'previous' ? ' до изменений' : ' после изменений')
              "
              :width="viewport.width"
              :height="viewport.height"
              :actual="actual"
              :sandbox-html="sandboxHtml && pane.label === 'HTML'"
              :profile="profile"
              :overrides="overrides[version]"
            />
          </div>
        </div>
        <details>
          <summary>Изменения в {{ draft.path }}</summary>
          <pre>{{ draft.diff }}</pre>
        </details>
        <details>
          <summary>
            Прямые потребители · {{ draft.impact.direct.length }}
          </summary>
          <ul>
            <li v-for="path of draft.impact.direct" :key="path">{{ path }}</li>
          </ul>
        </details>
        <div class="frame-actions">
          <label
            ><input v-model="confirmed" type="checkbox" :disabled="busy" />
            Изменить общую библиотеку для всех приложений</label
          >
          <button
            class="open-frame"
            type="button"
            :disabled="busy || !confirmed"
            @click="run('write')"
          >
            Записать токен
          </button>
        </div>
      </template>
    </div>
  </details>
</template>

<style lang="scss" scoped>
.token-edit {
  overflow-wrap: anywhere;
  &__body,
  &__pair {
    display: grid;
    gap: var(--space-toolbar);
    grid-template-columns: minmax(0, 1fr);
  }
  &__body {
    margin-block-start: var(--space-toolbar);
  }
  &__pair {
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr));
  }
  &__pair > div {
    min-width: 0;
  }
  &__value,
  .frame-actions {
    display: flex;
    align-items: center;
    gap: var(--space-control);
    flex-wrap: wrap;
  }
  &__value span {
    display: inline-block;
    width: 1.35rem;
    height: 1.35rem;
    border-radius: 50%;
    border: 1px solid var(--line);
  }
  p,
  .detail__controls {
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }
  input[type="text"] {
    min-width: 0;
    max-width: 100%;
    padding: var(--space-control);
    border: 1px solid var(--line);
    border-radius: var(--panel-radius);
    background: var(--surface);
    color: var(--ink);
    font: inherit;
  }
  button:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
  :deep(.preview__surface) {
    margin-block-start: var(--space-tight);
    min-height: 0;
    min-width: 0;
    padding: var(--space-control);
    border-radius: var(--panel-radius);
  }
  :deep(.preview__surface[data-actual]) {
    max-height: min(60vh, 18rem);
  }
  :deep(iframe) {
    border: 0;
    background: var(--surface);
  }
}
</style>
