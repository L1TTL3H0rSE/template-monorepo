<script setup lang="ts">
import { useResizeObserver } from "@vueuse/core";
import {
  computed,
  onMounted,
  onScopeDispose,
  reactive,
  ref,
  useId,
  useTemplateRef,
  watch,
} from "vue";

import {
  comparisonSourceKey,
  readComparison,
  type ComparisonSide,
  type ComparisonSource,
  type ComparisonState,
} from "./comparisonState";
import { previewRevision } from "./previewRevision";
import { figmaUrl } from "../figma";
import {
  exactSize,
  resolveSize,
  type Viewport,
  type Viewports,
} from "../viewports";

export type { ComparisonSource } from "./comparisonState";

const props = defineProps<{
  sources: ComparisonSource[];
  viewports: Viewports;
  viewport: Viewport;
  memoryKey?: string;
  experiment?: boolean;
}>();

const stage = useTemplateRef("stage");
const controlId = useId();
const page = document.baseURI;
const active = ref(!!props.experiment);
const saved = ref("");
const restoreText = ref("");
const zoom = ref(100);
const left = ref(defaultLeft());
const right = ref(defaultRight());
const baseSize = ref("");
const alternate = ref("");
const overlay = ref(false);
const opacity = ref(50);
const sync = ref(true);
const fullPage = ref(false);
const space = ref(0);
const areas = ref(["", ""]);
const scrolls = ref<([number, number] | undefined)[]>([]);
const crops = ref<(DOMRect | undefined)[]>([]);
const errors = ref<string[]>([]);
const remembered = new Map<string, Pick<ComparisonSide, "area" | "scroll">>();
const notes = reactive(new Map<string, string>());
const frames = new Map<number, HTMLIFrameElement>();
const observers = new Map<number, AbortController>();
const pendingScroll = new Map<number, [number, number]>();
const restoredScroll = new Map<number, [number, number]>();
let pendingResize = 0;
let loadingMemory = false;

const context = computed(
  () =>
    props.memoryKey ??
    JSON.stringify([
      location.pathname,
      new URLSearchParams(location.hash.slice(1)).get("frame"),
      props.experiment,
    ]),
);
const sourceKeys = computed(() =>
  props.sources.map((source) => comparisonSourceKey(source, page)),
);
const selected = computed(() =>
  [left.value, right.value].map(
    (id) =>
      props.sources.find((source) => source.id === id) ?? props.sources[0],
  ),
);
const selectedKeys = computed(() =>
  selected.value.map((source) => source && comparisonSourceKey(source, page)),
);
const panes = computed(() =>
  selected.value
    .map((source, i) => {
      if (!source) {
        return;
      }
      const leftViewport =
        resolveSize(props.viewports, baseSize.value) ?? props.viewport;
      const viewport =
        (i === 1 && resolveSize(props.viewports, alternate.value)) ||
        leftViewport;
      const width = source.figma?.width ?? viewport.width;
      const height = viewport.height;
      const rect = crops.value[i];
      const w = rect?.width ?? width;
      const h = rect?.height ?? height;
      const scale =
        (Math.min(1, space.value / (overlay.value ? 1 : 2) / w) * zoom.value) /
        100;
      return {
        source,
        isolated: new URL(source.src, page).origin !== location.origin,
        viewport,
        width,
        height,
        style: { width: w * scale + "px", height: h * scale + "px" },
        transform: `scale(${scale}) translate(${-(rect?.x ?? 0)}px,${-(rect?.y ?? 0)}px)`,
      };
    })
    .filter((pane) => pane !== undefined),
);

function defaultLeft() {
  return (
    props.sources.find((source) => source.figma?.approval?.source === "figma")
      ?.id ??
    props.sources.at(1)?.id ??
    props.sources[0]?.id ??
    ""
  );
}

function defaultRight() {
  return (
    props.sources.find((source) => source.id === "vue")?.id ??
    props.sources[0]?.id ??
    ""
  );
}

function storageKey(scope = context.value) {
  return "opendesign:comparison:" + scope;
}

function sourceNote(index: number) {
  const key = selectedKeys.value[index];
  return key
    ? (notes.get(key) ?? selected.value[index]?.figma?.exception ?? "")
    : "";
}

function changeNote(index: number, event: Event) {
  const key = selectedKeys.value[index];
  if (key) {
    notes.set(key, (event.target as HTMLInputElement).value);
  }
}

function resetFrames() {
  for (const control of observers.values()) {
    control.abort();
  }
  observers.clear();
  frames.clear();
  pendingScroll.clear();
  restoredScroll.clear();
  crops.value = [];
  errors.value = [];
}

function findArea(doc: Document, marker: string) {
  return Array.from(doc.querySelectorAll("[data-design-element]")).filter(
    (node) => node.getAttribute("data-design-element") === marker,
  );
}

function chooseArea(index: number) {
  const marker = areas.value[index]?.trim();
  const doc = frames.get(index)?.contentDocument;
  if (marker && doc) {
    const matches = findArea(doc, marker);
    if (matches.length === 1) {
      matches[0]!.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }
  measure(index);
}

function measure(index: number) {
  const doc = frames.get(index)?.contentDocument;
  if (!doc) {
    return;
  }
  const marker = areas.value[index]?.trim();
  errors.value[index] = "";
  crops.value[index] = undefined;
  if (marker) {
    const matches = findArea(doc, marker);
    if (matches.length !== 1) {
      errors.value[index] =
        "Нужна одна область «" + marker + "». Найдено: " + matches.length;
      return;
    }
    const target = matches[0]!;
    const box = target.getBoundingClientRect();
    if (
      !box.width ||
      !box.height ||
      doc.defaultView?.getComputedStyle(target).visibility === "hidden"
    ) {
      errors.value[index] = "Область скрыта";
      return;
    }
    crops.value[index] = box;
  } else if (fullPage.value) {
    const html = doc.documentElement;
    crops.value[index] = new DOMRect(
      0,
      0,
      html.clientWidth,
      Math.min(32768, html.scrollHeight),
    );
  }
}

function restoreScroll(index: number, win: Window) {
  const position = pendingScroll.get(index);
  if (!position) {
    return;
  }
  win.scrollTo({ left: position[0], top: position[1], behavior: "instant" });
  restoredScroll.set(index, [win.scrollX, win.scrollY]);
  if (
    Math.abs(win.scrollX - position[0]) < 1 &&
    Math.abs(win.scrollY - position[1]) < 1
  ) {
    pendingScroll.delete(index);
  }
}

function connect(event: Event, index: number) {
  const frame = event.target as HTMLIFrameElement;
  if (!frame.isConnected || new URL(frame.src).origin !== location.origin) {
    return;
  }
  observers.get(index)?.abort();
  const document = frame.contentDocument;
  const win = document?.defaultView;
  if (!win || !document?.body) {
    observers.delete(index);
    frames.delete(index);
    errors.value[index] = "Документ недоступен для сравнения";
    return;
  }
  const control = new AbortController();
  observers.set(index, control);
  frames.set(index, frame);
  const position = scrolls.value[index];
  if (position) {
    pendingScroll.set(index, position);
  }
  const scroll = () => {
    measure(index);
    const restoring = pendingScroll.get(index);
    if (restoring) {
      restoreScroll(index, win);
      return;
    }
    const restored = restoredScroll.get(index);
    restoredScroll.delete(index);
    if (
      restored &&
      restored[0] === win.scrollX &&
      restored[1] === win.scrollY
    ) {
      return;
    }
    scrolls.value[index] = [win.scrollX, win.scrollY];
    const otherFrame = frames.get(1 - index);
    const other = otherFrame?.contentDocument && otherFrame.contentWindow;
    if (
      sync.value &&
      other &&
      !pendingScroll.has(1 - index) &&
      (win.scrollY !== other.scrollY || win.scrollX !== other.scrollX)
    ) {
      other.scrollTo({
        left: win.scrollX,
        top: win.scrollY,
        behavior: "instant",
      });
    }
  };
  win.addEventListener("scroll", scroll, { signal: control.signal });
  const resumeManualScroll = () => {
    pendingScroll.delete(index);
    restoredScroll.delete(index);
  };
  win.addEventListener("wheel", resumeManualScroll, {
    signal: control.signal,
    passive: true,
  });
  win.addEventListener("touchstart", resumeManualScroll, {
    signal: control.signal,
    passive: true,
  });
  win.addEventListener("keydown", resumeManualScroll, {
    signal: control.signal,
  });
  let tick = 0;
  const remeasure = () => {
    cancelAnimationFrame(tick);
    tick = requestAnimationFrame(() => {
      if (!control.signal.aborted) {
        restoreScroll(index, win);
        measure(index);
      }
    });
  };
  // Наблюдатели принадлежат документу фрейма и не переживают его закрытие.
  const resize = new win.ResizeObserver(remeasure);
  resize.observe(document.body);
  const mutation = new win.MutationObserver(remeasure);
  mutation.observe(document.body, {
    attributes: true,
    attributeFilter: ["data-design-element", "hidden", "class", "style"],
    childList: true,
    subtree: true,
  });
  control.signal.addEventListener("abort", () => {
    cancelAnimationFrame(tick);
    resize.disconnect();
    mutation.disconnect();
  });
  restoreScroll(index, win);
  measure(index);
}

function imageLoaded(event: Event, index: number) {
  const img = event.target as HTMLImageElement;
  errors.value[index] = "";
  crops.value[index] = new DOMRect(0, 0, img.naturalWidth, img.naturalHeight);
}

function snapshot(): ComparisonState | undefined {
  const sides: ComparisonSide[] = [];
  for (const [index, pane] of panes.value.entries()) {
    const source = selectedKeys.value[index];
    if (!pane || !source) {
      return;
    }
    const win =
      frames.get(index)?.contentDocument && frames.get(index)?.contentWindow;
    const position: [number, number] | undefined = win
      ? [win.scrollX, win.scrollY]
      : undefined;
    const rect = crops.value[index];
    sides.push({
      source,
      viewport: { width: pane.viewport.width, height: pane.viewport.height },
      area:
        !pane.isolated && !pane.source.figma
          ? areas.value[index] || undefined
          : undefined,
      bounds: rect
        ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
        : undefined,
      scroll:
        !pane.isolated && !pane.source.figma
          ? (pendingScroll.get(index) ?? position ?? scrolls.value[index])
          : undefined,
      exception: sourceNote(index) || undefined,
    });
  }
  return {
    version: 1,
    context: context.value,
    sides: [sides[0]!, sides[1]!],
    zoom: zoom.value,
    opacity: opacity.value,
    overlay: overlay.value,
    fullPage: fullPage.value,
    sync: sync.value,
  };
}

function restoreComparison(raw: string) {
  try {
    const state = readComparison(raw, context.value, props.sources, page);
    const [lhs, rhs] = state.sides;
    left.value = props.sources[sourceKeys.value.indexOf(lhs.source)]!.id;
    right.value = props.sources[sourceKeys.value.indexOf(rhs.source)]!.id;
    baseSize.value = exactSize(lhs.viewport);
    alternate.value =
      exactSize(lhs.viewport) === exactSize(rhs.viewport)
        ? ""
        : exactSize(rhs.viewport);
    overlay.value = state.overlay;
    opacity.value = state.opacity;
    zoom.value = state.zoom;
    fullPage.value = state.fullPage;
    sync.value = state.sync;
    areas.value = [lhs.area ?? "", rhs.area ?? ""];
    scrolls.value = [lhs.scroll, rhs.scroll];
    for (const side of state.sides) {
      notes.set(side.source, side.exception ?? "");
    }
    for (const [index, frame] of frames) {
      const win = frame.contentDocument && frame.contentWindow;
      const position = scrolls.value[index];
      if (win && position) {
        pendingScroll.set(index, position);
        restoreScroll(index, win);
      }
      measure(index);
    }
    active.value = true;
    saved.value = "Параметры сравнения восстановлены";
  } catch (reason) {
    saved.value = reason instanceof Error ? reason.message : String(reason);
  }
}

function loadMemory() {
  loadingMemory = true;
  try {
    const storedNotes: unknown = JSON.parse(
      sessionStorage.getItem(storageKey() + ":notes") ?? "[]",
    );
    if (Array.isArray(storedNotes)) {
      for (const entry of storedNotes) {
        if (
          Array.isArray(entry) &&
          sourceKeys.value.includes(entry[0]) &&
          typeof entry[1] === "string" &&
          entry[1].length <= 1000
        ) {
          notes.set(entry[0], entry[1]);
        }
      }
    }
    const raw = sessionStorage.getItem(storageKey());
    if (raw) {
      restoreComparison(raw);
    }
  } catch {
    saved.value = "Хранилище недоступно. Параметры можно скопировать.";
  } finally {
    loadingMemory = false;
  }
}

async function saveComparison() {
  const state = snapshot();
  if (!state) {
    return;
  }
  try {
    await navigator.clipboard.writeText(JSON.stringify(state, null, 2));
    saved.value = "Параметры сравнения скопированы";
  } catch {
    saved.value = "Нет доступа к буферу обмена";
  }
}

useResizeObserver(stage, ([entry]) => {
  if (entry && space.value !== entry.contentRect.width) {
    cancelAnimationFrame(pendingResize);
    pendingResize = requestAnimationFrame(() => {
      space.value = entry.contentRect.width;
    });
  }
});
watch(
  selectedKeys,
  (next, previous) => {
    if (next.every((key, index) => key === previous[index])) {
      return;
    }
    for (const [index, key] of previous.entries()) {
      if (key) {
        remembered.set(JSON.stringify([index, key]), {
          area: areas.value[index],
          scroll: scrolls.value[index],
        });
      }
    }
    if (
      next.some(
        (key, index) =>
          key &&
          previous[index] &&
          key !== previous[index] &&
          JSON.parse(key)[0] === JSON.parse(previous[index]!)[0],
      )
    ) {
      saved.value = "Источник изменился. Проверьте привязку области.";
    }
    resetFrames();
    const memories = next.map((key, index) =>
      remembered.get(JSON.stringify([index, key])),
    );
    areas.value = memories.map((value) => value?.area ?? "");
    scrolls.value = memories.map((value) => value?.scroll);
  },
  { flush: "sync" },
);
watch(
  active,
  (open) => {
    if (!open) {
      resetFrames();
    }
  },
  { flush: "sync" },
);
watch(sourceKeys, () => {
  if (!props.sources.some(({ id }) => id === left.value)) {
    left.value = defaultLeft();
    saved.value = "Левый источник недоступен. Выберите другой.";
  }
  if (!props.sources.some(({ id }) => id === right.value)) {
    right.value = defaultRight();
    saved.value = "Правый источник недоступен. Выберите другой.";
  }
});
watch(
  [fullPage, alternate, baseSize, overlay, () => props.viewport],
  () => {
    measure(0);
    measure(1);
  },
  { flush: "post" },
);
watch(context, () => {
  remembered.clear();
  notes.clear();
  resetFrames();
  areas.value = ["", ""];
  scrolls.value = [];
  baseSize.value = "";
  alternate.value = "";
  zoom.value = 100;
  opacity.value = 50;
  fullPage.value = false;
  overlay.value = false;
  sync.value = true;
  saved.value = "";
  left.value = defaultLeft();
  right.value = defaultRight();
  loadMemory();
});
watch(
  [
    left,
    right,
    active,
    areas,
    scrolls,
    notes,
    zoom,
    fullPage,
    overlay,
    opacity,
    sync,
    baseSize,
    alternate,
  ],
  () => {
    if (!active.value || loadingMemory) {
      return;
    }
    const state = snapshot();
    if (!state) {
      return;
    }
    try {
      sessionStorage.setItem(storageKey(), JSON.stringify(state));
      sessionStorage.setItem(
        storageKey() + ":notes",
        JSON.stringify([...notes]),
      );
    } catch {
      // Копирование остаётся доступным в браузерах, которые блокируют sessionStorage.
    }
  },
  { deep: true },
);
onMounted(loadMemory);
onScopeDispose(() => {
  cancelAnimationFrame(pendingResize);
  resetFrames();
});
</script>
<template>
  <details
    class="catalog-disclosure"
    :open="active"
    @toggle="active = ($event.target as HTMLDetailsElement).open"
  >
    <summary>
      {{
        experiment
          ? "Сравнить эксперимент с HTML"
          : "Сравнить варианты и размеры"
      }}
    </summary>
    <div v-if="active" class="preview comparison-lab">
      <div class="preview__devices">
        <label
          >Слева
          <select v-model="left" aria-label="Источник слева">
            <option
              v-for="source in sources"
              :key="source.id"
              :value="source.id"
            >
              {{ source.label }}
            </option>
          </select></label
        >
        <label
          >Справа
          <select v-model="right" aria-label="Источник справа">
            <option
              v-for="source in sources"
              :key="source.id"
              :value="source.id"
            >
              {{ source.label }}
            </option>
          </select></label
        >
        <label
          >Размер слева
          <select v-model="baseSize" aria-label="Размер слева">
            <option value="">Размер из витрины</option>
            <option
              v-if="
                baseSize &&
                !viewports.options.some((size) => size.id === baseSize)
              "
              :value="baseSize"
            >
              Сохранённый размер · {{ baseSize }}
            </option>
            <option
              v-for="size in viewports.options"
              :key="size.id"
              :value="size.id"
            >
              {{ size.label }} · {{ size.width }}
            </option>
          </select></label
        >
        <label v-if="!overlay"
          >Размер справа
          <select v-model="alternate" aria-label="Размер справа">
            <option value="">Как слева</option>
            <option
              v-if="
                alternate &&
                !viewports.options.some((size) => size.id === alternate)
              "
              :value="alternate"
            >
              Сохранённый размер · {{ alternate }}
            </option>
            <option
              v-for="size in viewports.options"
              :key="size.id"
              :value="size.id"
            >
              {{ size.label }} · {{ size.width }}
            </option>
          </select></label
        >
        <label><input v-model="overlay" type="checkbox" />Наложение</label>
        <input
          v-if="overlay"
          v-model.number="opacity"
          aria-label="Прозрачность правой стороны"
          type="range"
          min="0"
          max="100"
        />
        <label><input v-model="sync" type="checkbox" />Общая прокрутка</label>
        <label><input v-model="fullPage" type="checkbox" />Вся страница</label>
        <label
          >Масштаб · {{ zoom }} %<input
            v-model.number="zoom"
            aria-label="Масштаб"
            type="range"
            min="25"
            max="100"
            step="5"
        /></label>
        <button
          type="button"
          :disabled="errors.some(Boolean)"
          @click="saveComparison"
        >
          Скопировать параметры сравнения
        </button>
        <span role="status">{{ saved }}</span>
      </div>
      <details class="catalog-disclosure">
        <summary>Восстановить сравнение</summary>
        <label :for="`${controlId}-snapshot`">Параметры сравнения JSON</label>
        <textarea
          :id="`${controlId}-snapshot`"
          v-model="restoreText"
          rows="4"
        />
        <button
          type="button"
          :disabled="!restoreText.trim()"
          @click="restoreComparison(restoreText)"
        >
          Применить параметры
        </button>
      </details>
      <div class="preview__devices">
        <template v-for="(pane, i) in panes" :key="i">
          <a
            v-if="pane.source.figma"
            :href="figmaUrl(pane.source.figma)"
            target="_blank"
            rel="noopener noreferrer"
            >{{ pane.source.figma.variant }} · {{ pane.source.figma.revision }}
            {{ pane.source.figma.exception }}</a
          >
          <span v-else-if="pane.isolated"
            >Изолированный макет · доступно сравнение окна</span
          >
          <label v-else
            >Метка {{ i ? "справа" : "слева" }}
            <input
              v-model="areas[i]"
              placeholder="data-design-element"
              @change="chooseArea(i)"
          /></label>
          <span v-if="errors[i]" role="alert">{{ errors[i] }}</span>
          <label>
            Исключение {{ i ? "справа" : "слева" }}
            <input
              :value="sourceNote(i)"
              maxlength="1000"
              @input="changeNote(i, $event)"
            />
          </label>
        </template>
      </div>
      <div
        ref="stage"
        class="comparison-lab__stage"
        :data-overlay="overlay || undefined"
      >
        <div
          v-for="(pane, i) in panes"
          :key="JSON.stringify([context, selectedKeys, i])"
          class="comparison-lab__crop"
          :style="{
            ...pane.style,
            visibility: errors[i] ? 'hidden' : undefined,
            opacity: overlay && i ? opacity / 100 : 1,
          }"
        >
          <img
            v-if="pane.source.figma"
            :src="pane.source.src"
            :alt="pane.source.label"
            :style="{ transform: pane.transform }"
            @load="imageLoaded($event, i)"
            @error="errors[i] = 'Снимок недоступен'"
          />
          <iframe
            v-else
            :key="previewRevision(pane.source.src)"
            :sandbox="
              pane.isolated ? 'allow-scripts allow-same-origin' : undefined
            "
            :credentialless="pane.isolated ? '' : undefined"
            :src="pane.source.src"
            :title="(i ? 'Справа · ' : 'Слева · ') + pane.source.label"
            :style="{
              width: pane.width + 'px',
              height:
                Math.max(pane.height, fullPage ? (crops[i]?.height ?? 0) : 0) +
                'px',
              transform: pane.transform,
            }"
            @load="connect($event, i)"
          />
        </div>
      </div>
    </div>
  </details>
</template>
<style lang="scss">
.comparison-lab {
  &__stage {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: start;
    background: var(--canvas);
  }
  &__stage[data-overlay] {
    grid-template-columns: 1fr;
  }
  &__stage[data-overlay] &__crop {
    grid-area: 1/1;
  }
  &__crop {
    overflow: clip;
    max-width: 100%;
  }
  &__crop :is(iframe, img) {
    display: block;
    max-width: none;
    max-height: none;
    transform-origin: left top;
    border: 0;
    border-radius: 0;
  }
  label {
    display: flex;
    align-items: center;
    gap: var(--space-tight);
    max-width: 100%;
    flex-wrap: wrap;
  }
  select,
  input {
    max-width: 100%;
  }
}
</style>
