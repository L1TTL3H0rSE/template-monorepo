<script setup lang="ts">
import { useEventListener } from "@vueuse/core";
import { computed, onScopeDispose, ref, shallowRef, watch } from "vue";

import ElementSourceEditor from "./ElementSourceEditor.vue";
import { inspectable, pairedTarget } from "./inspectPreview";
import { connectLive } from "./liveAccess";
import { measureElement } from "./measureElement";
import { usePreviewMounts, type Side } from "./usePreviewMounts";
import type { LiveSession } from "../liveClient";
import { liveSeconds, safeMarker, type StyleMetric } from "../liveProtocol";

const props = defineProps<{
  host: HTMLElement | null;
  frame: string;
  fixture?: string;
  variant?: string;
  side: Side;
  comparing: boolean;
}>();
const emit = defineEmits<{ task: [marker: string] }>();

const labels = { vue: "Vue", html: "HTML", nuxt: "Nuxt" };
const local =
  window.isSecureContext &&
  ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);
const open = ref(false);
const expanded = ref(false);
const side = ref<Side>(props.comparing ? "vue" : props.side);
const selected = shallowRef<Partial<Record<Side, HTMLElement>>>({});
const picking = ref<Side>();
const outline = ref<Record<string, string>>();
const hint = ref("");
const sharing = ref(false);
const code = ref("");
const status = ref("");
let grant: AbortController | undefined;
let picker: AbortController | undefined;

const mounts = usePreviewMounts(() => props.host, invalidate);

const sides = computed<Side[]>(() =>
  props.comparing ? ["html", "vue"] : [props.side],
);
const current = computed(() => mounts.value[side.value]);
const counterpart = computed(() => (side.value === "html" ? "vue" : "html"));
const ready = computed(() => {
  const mount = mounts.value[side.value];
  if (!mount) {
    return false;
  }
  if (mount.side === "vue") {
    return mount.doc.getElementById("frame")?.dataset.designRender === "ready";
  }
  if (mount.side === "nuxt") {
    return !!mount.doc.querySelector("[data-design-screen]");
  }
  return true;
});

const readings = computed(() =>
  sides.value.map((target) => ({ side: target, value: measured(target) })),
);
const hasSelection = computed(() => readings.value.some(({ value }) => value));
const binding = computed(() => {
  const html = selected.value.html;
  const painted =
    html?.isConnected && html.ownerDocument === mounts.value.html?.doc;
  const chosen = painted ? html : selected.value[side.value];
  if (!chosen?.isConnected) {
    return;
  }
  const marker = safeMarker(chosen.dataset.designElement);
  const id = safeMarker(chosen.id);
  const selector = marker
    ? '[data-design-element="' + marker + '"]'
    : id && '[id="' + id + '"]';
  return {
    target: {
      kind: "element" as const,
      frame: props.frame,
      variant: props.variant,
      fixture: props.fixture,
      marker,
      id,
      entry: painted
        ? safeMarker(chosen.ownerDocument.documentElement.dataset.designEntry)
        : undefined,
    },
    hasHtml: !!(
      painted &&
      selector &&
      chosen.ownerDocument.querySelectorAll(selector).length === 1
    ),
  };
});

const rows = computed(() => [
  group("Ширина · высота", "width", "height"),
  group("Положение X · Y", "x", "y"),
  group(
    "Внутренний отступ",
    "paddingTop",
    "paddingRight",
    "paddingBottom",
    "paddingLeft",
  ),
  group(
    "Границы",
    "borderTopWidth",
    "borderRightWidth",
    "borderBottomWidth",
    "borderLeftWidth",
  ),
  group(
    "Внешний отступ",
    "marginTop",
    "marginRight",
    "marginBottom",
    "marginLeft",
  ),
  group("Интервал строк · столбцов", "rowGap", "columnGap"),
  group("До соседа", "nextGap"),
  group("Переполнение X · Y", "overflowX", "overflowY"),
  group("Кегль · высота строки", "fontSize", "lineHeight"),
  group("Насыщенность · строки", "fontWeight", "lines"),
  {
    title: "Шрифт",
    values: readings.value.map(({ value }) =>
      value
        ? value.family +
          (value.fontLoaded === false
            ? " · не загружен"
            : value.fontLoaded
              ? " · загружен"
              : " · загрузка неизвестна")
        : "—",
    ),
  },
]);
const paired = computed(
  () => props.comparing && readings.value.every(({ value }) => value),
);
const differences = computed(() =>
  paired.value
    ? rows.value.filter(({ values }) => values[0] !== values[1])
    : [],
);
const visibleRows = computed(() =>
  expanded.value
    ? rows.value
    : rows.value.filter(
        (row, i) =>
          i === 0 ||
          (!paired.value && i < 3) ||
          differences.value.includes(row),
      ),
);

function measured(target: Side) {
  const node = selected.value[target];
  if (
    mounts.value[target]?.doc !== node?.ownerDocument ||
    !node?.isConnected ||
    !node.getClientRects().length
  ) {
    return;
  }
  return measureElement(node);
}

function group(title: string, ...keys: StyleMetric[]) {
  const values = readings.value.map(({ value }) =>
    keys
      .map(
        (key) =>
          value?.metrics[key] ?? (value && key === "lineHeight" ? "авто" : "—"),
      )
      .join(" · "),
  );
  return { title, values };
}

function stopPicking() {
  picker?.abort();
  picker = undefined;
  picking.value = undefined;
  outline.value = undefined;
}

function revoke() {
  grant?.abort();
  grant = undefined;
  code.value = "";
  sharing.value = false;
}

function invalidate() {
  stopPicking();
  if (sharing.value) {
    revoke();
    status.value = "Фрейм изменился. Предыдущий код отозван.";
  }
}

function pick(target: Side) {
  const mount = mounts.value[target];
  stopPicking();
  if (!mount) {
    return;
  }
  picking.value = target;
  picker = new AbortController();
  const options = { signal: picker.signal, capture: true };
  const preview = (event: Event) => {
    const node = inspectable(event.target as HTMLElement);
    if (!node) {
      outline.value = undefined;
      return;
    }
    const box = node.getBoundingClientRect();
    const bounds = mount.frame.getBoundingClientRect();
    const scale = bounds.width / mount.frame.offsetWidth;
    outline.value = {
      left: bounds.left + box.left * scale + "px",
      top: bounds.top + box.top * scale + "px",
      width: box.width * scale + "px",
      height: box.height * scale + "px",
    };
  };
  const choose = (event: Event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    const node = inspectable(event.target as HTMLElement);
    stopPicking();
    if (!node) {
      hint.value = "Закрытые поля нельзя измерить.";
      return;
    }
    if (target !== side.value) {
      selected.value = { ...selected.value, [target]: node };
      hint.value = "Пара выбрана вручную.";
      return;
    }
    const other = mounts.value[counterpart.value];
    const pair = other && pairedTarget(node, other.doc);
    selected.value = { [target]: node, [counterpart.value]: pair };
    hint.value =
      props.comparing && !pair
        ? "Однозначной пары нет. Выберите второй элемент вручную."
        : "";
  };
  mount.doc.addEventListener("pointermove", preview, options);
  mount.doc.addEventListener("focusin", preview, options);
  mount.doc.addEventListener(
    "pointerleave",
    () => {
      outline.value = undefined;
    },
    options,
  );
  mount.doc.addEventListener("click", choose, options);
  mount.doc.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        stopPicking();
      } else if (event.key === "Enter") {
        choose(event);
      }
    },
    options,
  );
}

async function share() {
  const mount = current.value;
  if (!local || !mount?.mount || !ready.value || sharing.value) {
    return;
  }
  const controller = new AbortController();
  grant = controller;
  sharing.value = true;
  status.value = "Подключаем фрейм…";
  const identity: LiveSession = {
    app: __DESIGN_PROJECT__,
    frame: props.frame,
    side: mount.side,
    mount: mount.mount,
    session: crypto.randomUUID(),
  };
  try {
    const sent = await connectLive(
      identity,
      controller.signal,
      (value) => {
        code.value = value;
        status.value =
          "Код действует " +
          liveSeconds +
          " секунд. Передайте его агенту для inspect_live.";
      },
      () => {
        if (!ready.value || current.value !== mount) {
          throw new Error("Сеанс устарел.");
        }
        return mount.snapshot(identity, selected.value[mount.side]);
      },
    );
    if (grant === controller) {
      status.value = sent
        ? "Агент получил данные. Код использован."
        : "Доступ закрыт. Получите новый код.";
    }
  } catch {
    if (grant === controller) {
      status.value = "Витрина не подключена к агенту.";
    }
  } finally {
    if (grant === controller) {
      revoke();
    }
  }
}

async function copyCode() {
  try {
    await navigator.clipboard.writeText(code.value);
    status.value = "Код скопирован.";
  } catch {
    status.value = "Выделите код и скопируйте вручную.";
  }
}

watch(side, invalidate);
watch(open, (active) => {
  if (!active) {
    invalidate();
  }
});
useEventListener(window, "keydown", (event) => {
  if (event.key === "Escape") {
    stopPicking();
  }
});
useEventListener(window, "pagehide", invalidate);
onScopeDispose(invalidate);
</script>

<template>
  <details
    class="catalog-disclosure inspector"
    @toggle="open = ($event.target as HTMLDetailsElement).open"
  >
    <summary>Инспектор элемента</summary>
    <div v-if="open" class="inspector__body">
      <div class="inspector__actions">
        <label v-if="comparing"
          >Сторона
          <select v-model="side" aria-label="Сторона инспектора">
            <option value="vue">Vue</option>
            <option value="html">HTML</option>
          </select>
        </label>
        <button v-if="picking" type="button" @click="stopPicking">
          Отменить выбор
        </button>
        <template v-else>
          <button type="button" :disabled="!ready" @click="pick(side)">
            Выбрать в {{ labels[side] }}
          </button>
          <button
            v-if="comparing && selected[side] && mounts[counterpart]"
            type="button"
            @click="pick(counterpart)"
          >
            Указать пару в {{ labels[counterpart] }}
          </button>
          <button
            v-if="hasSelection"
            type="button"
            :aria-pressed="expanded"
            @click="expanded = !expanded"
          >
            {{ expanded ? "Свернуть" : "Все параметры" }}
          </button>
          <button
            v-if="hasSelection"
            type="button"
            @click="
              selected = {};
              hint = '';
            "
          >
            Сбросить замеры
          </button>
        </template>
      </div>
      <p v-if="!ready">
        Нет доступа к содержимому. Дождитесь загрузки или выберите локальный
        фрейм.
      </p>
      <p v-else-if="picking" role="status">
        Нажмите элемент в {{ labels[picking] }} или выберите его клавишей Enter.
        Esc отменит выбор.
      </p>
      <p v-else-if="hint" role="status">{{ hint }}</p>
      <p v-else-if="!hasSelection">
        Выберите элемент в превью, чтобы увидеть размеры, отступы и типографику.
      </p>
      <template v-if="hasSelection">
        <p v-if="paired && !differences.length">
          Измеренные параметры совпадают.
        </p>
        <table class="inspector__table">
          <caption>
            Размеры в CSS-пикселях. Отступы идут сверху по часовой стрелке.
          </caption>
          <thead>
            <tr>
              <th scope="col">Свойство</th>
              <th v-for="target in sides" :key="target" scope="col">
                {{ labels[target] }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in visibleRows"
              :key="row.title"
              :data-different="differences.includes(row) || undefined"
            >
              <th scope="row">{{ row.title }}</th>
              <td v-for="(value, i) in row.values" :key="i">{{ value }}</td>
            </tr>
          </tbody>
        </table>
        <ElementSourceEditor
          v-if="binding && local"
          :key="JSON.stringify(binding)"
          :target="binding.target"
          :has-html="binding.hasHtml"
          @task="emit('task', $event)"
        />
        <details class="inspector__access">
          <summary>Источники стилей и переменные</summary>
          <p>
            Показаны совпадения CSS-селекторов. Итоговое значение может задать
            другое правило.
          </p>
          <p v-for="entry in readings" :key="entry.side">
            <strong>{{ labels[entry.side] }}</strong> ·
            {{ entry.value?.candidates.join(", ") || "Источник не определён" }}
            <span class="inspector__tokens">
              <code v-for="token in entry.value?.tokens" :key="token">{{
                token
              }}</code>
            </span>
          </p>
        </details>
      </template>
      <details
        class="inspector__access"
        @toggle="!($event.target as HTMLDetailsElement).open && invalidate()"
      >
        <summary>Доступ агента к открытому фрейму</summary>
        <p v-if="!local">
          Для подключения агента откройте витрину на localhost.
        </p>
        <p v-else>
          Один запрос к {{ labels[side] }} в этой вкладке. Агент получит
          размеры, состояния элементов, фокус и счётчики событий. Тексты,
          значения полей, снимки и данные хранилища не передаются.
        </p>
        <div v-if="local" class="inspector__actions">
          <button
            v-if="!sharing"
            type="button"
            :disabled="!ready"
            @click="share"
          >
            Разрешить один запрос
          </button>
          <template v-else>
            <code v-if="code">{{ code }}</code>
            <button v-if="code" type="button" @click="copyCode">
              Скопировать код
            </button>
            <button
              type="button"
              @click="
                revoke();
                status = 'Доступ отозван.';
              "
            >
              Отозвать доступ
            </button>
          </template>
        </div>
        <p role="status">{{ status }}</p>
      </details>
    </div>
  </details>
  <Teleport to="body">
    <div
      v-if="outline"
      aria-hidden="true"
      class="inspector__outline"
      :style="outline"
    />
  </Teleport>
</template>

<style lang="scss" scoped>
.inspector {
  font-size: var(--caption-size);
  overflow-wrap: anywhere;

  &__body,
  &__access {
    padding-block-start: var(--space-control);
    display: grid;
    gap: var(--space-control);
  }

  &__tokens {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-tight);

    code {
      padding: var(--space-tight);
      border-radius: var(--panel-radius);
      background: var(--canvas);
    }
  }

  &__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-control);

    select {
      padding: var(--space-tight);
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: var(--panel-radius);
      color: var(--ink);
    }

    button {
      border: 1px solid var(--line);
      color: var(--accent);
      background: var(--page);
    }

    button:disabled {
      color: var(--muted);
      cursor: default;
    }
  }

  &__access {
    border-block-start: 1px solid var(--line);
    color: var(--muted);
  }

  &__table {
    width: 100%;
    table-layout: fixed;
    border-collapse: collapse;
    font-variant-numeric: tabular-nums;

    th,
    td,
    caption {
      padding: var(--space-tight);
      text-align: start;
    }

    tr[data-different] {
      background: var(--accent-soft);
    }
  }

  &__outline {
    position: fixed;
    z-index: 10;
    pointer-events: none;
    outline: 2px solid var(--accent);
  }
}
</style>
