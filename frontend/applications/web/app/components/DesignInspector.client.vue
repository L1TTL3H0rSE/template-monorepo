<script setup lang="ts">
import {
  createFeedbackClient,
  feedbackSource,
  type FeedbackContext,
} from "@starter/design-catalog/feedback";
import { designScreenshot } from "@starter/design-catalog/screenshot";
import {
  useEventListener,
  useMutationObserver,
  useWindowSize,
} from "@vueuse/core";
import { computed, nextTick, onMounted, ref, shallowRef, watch } from "vue";

import {
  designFrameUrl,
  publicationUrl,
  type DesignToolsOptions,
} from "~/utils/designTools";

interface Draft {
  key: string;
  author: string;
  text: string;
  revision?: string;
  screenshotData?: string;
  sent?: { author: string; text: string };
  context: Omit<FeedbackContext, "showcaseRevision">;
}

const props = defineProps<{ options: DesignToolsOptions }>();

const windowSize = useWindowSize();

const feedback = props.options.feedback;
const client = feedback && createFeedbackClient(feedback.apiBase);
const storageKey = "opendesign-feedback-draft";
const root = shallowRef<HTMLElement>();
const modal = shallowRef<HTMLElement>();
const dock = ref<HTMLElement>();
const comment = ref<HTMLTextAreaElement>();
const pickAction = ref<HTMLButtonElement>();
const sentLink = ref<HTMLAnchorElement>();
const screen = ref("");
const fixture = ref<string>();
const picking = ref(false);
const draft = ref<Draft>();
const opener = shallowRef<HTMLElement>();
const screenshot = shallowRef<Blob>();
const captureState = ref<"loading" | "ready" | "missing">("missing");
const submitting = ref(false);
const submitError = ref("");
const threadLink = ref("");
const panelOpen = ref(false);
const pickHint = ref("");

const device = computed(
  () => windowSize.width.value + "x" + windowSize.height.value,
);
const screenLink = computed(() =>
  designFrameUrl(props.options, screen.value, {
    fixture: fixture.value,
    device: device.value,
  }),
);
const elementLink = computed(() => {
  const entry = draft.value?.context;
  return entry && entry.frame !== entry.screen
    ? designFrameUrl(props.options, entry.frame, { device: device.value })
    : undefined;
});
const screenTarget = computed(() =>
  modal.value?.dataset.designFrame
    ? modal.value
    : modal.value
      ? undefined
      : root.value,
);

function updateScreen() {
  root.value = Array.from(
    document.querySelectorAll<HTMLElement>("[data-design-screen]"),
  ).at(-1);
  screen.value = root.value?.dataset.designScreen ?? "";
  fixture.value = root.value?.dataset.designFixture || undefined;
  modal.value =
    document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]') ??
    undefined;
}

function restoreDraft() {
  updateScreen();
  if (!feedback) {
    return;
  }
  try {
    const saved = sessionStorage.getItem(storageKey);
    if (saved) {
      const restored = JSON.parse(saved) as Draft;
      restored.context.url = feedbackSource(restored.context.url);
      draft.value = restored;
      if (restored.screenshotData) {
        const raw = atob(restored.screenshotData.split(",")[1] ?? "");
        const bytes = Uint8Array.from(raw, (char) => char.charCodeAt(0));
        screenshot.value = new Blob([bytes], { type: "image/png" });
        captureState.value = "ready";
      }
    }
  } catch {
    submitError.value = "Сохранённый черновик недоступен.";
  }
}

function persistDraft(value = draft.value) {
  try {
    if (value) {
      sessionStorage.setItem(storageKey, JSON.stringify(value));
    } else {
      sessionStorage.removeItem(storageKey);
    }
  } catch {
    // Черновик остаётся доступен в открытом виджете.
    return;
  }
}

function closePanel() {
  panelOpen.value = false;
  const target = opener.value;
  if (target?.isConnected && (!modal.value || modal.value.contains(target))) {
    target.focus({ preventScroll: true });
    if (document.activeElement === target) {
      return;
    }
  }
  pickAction.value?.focus({ preventScroll: true });
}

function pick(event: MouseEvent | KeyboardEvent) {
  if (event instanceof KeyboardEvent && (event.isComposing || event.repeat)) {
    return;
  }
  if (event instanceof KeyboardEvent && event.key === "Escape") {
    if (picking.value) {
      event.preventDefault();
      event.stopImmediatePropagation();
      picking.value = false;
      pickAction.value?.focus({ preventScroll: true });
    } else if (
      panelOpen.value &&
      event.target instanceof Node &&
      dock.value?.contains(event.target)
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!submitting.value) {
        closePanel();
      }
    }
    return;
  }
  if (!picking.value) {
    return;
  }
  if (
    !(event.target instanceof Element) ||
    dock.value?.contains(event.target) ||
    (event instanceof KeyboardEvent && event.key !== "Enter")
  ) {
    return;
  }
  event.preventDefault();
  event.stopImmediatePropagation();
  updateScreen();

  const target = event.target.closest<HTMLElement>("[data-design-frame]");
  if (!target || (modal.value && !modal.value.contains(target))) {
    picking.value = false;
    pickHint.value =
      screenTarget.value && feedback
        ? "Здесь нет привязки к витрине. Выберите выделенный компонент или нажмите «Комментировать экран»."
        : "Здесь нет привязки к витрине. Выберите выделенный компонент.";
    return;
  }
  picking.value = false;
  if (feedback) {
    return beginFeedback(target, event);
  }
  const frame = target.dataset.designFrame ?? "";
  const url = designFrameUrl(props.options, frame, {
    device: device.value,
    fixture: frame === screen.value ? fixture.value : undefined,
  });
  if (url) {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

function togglePicking() {
  if (submitting.value) {
    return;
  }
  if (picking.value) {
    picking.value = false;
    return;
  }
  panelOpen.value = false;
  pickHint.value = "";
  picking.value = true;
}

async function openPanel(event?: MouseEvent) {
  if (event?.currentTarget instanceof HTMLElement) {
    opener.value = event.currentTarget;
  }
  panelOpen.value = true;
  await nextTick();
  comment.value?.focus();
}

async function beginFeedback(
  target: HTMLElement,
  event?: MouseEvent | KeyboardEvent,
  wholeScreen = false,
) {
  const frame = target.dataset.designFrame;
  if (!frame || !screen.value || !feedback) {
    return;
  }
  picking.value = false;
  pickHint.value = "";
  const element = target.dataset.designElement;
  const focused = document.activeElement;
  const mousePoint =
    !wholeScreen && event instanceof MouseEvent && event.detail > 0;
  const primaryTarget =
    event?.currentTarget instanceof HTMLElement
      ? event.currentTarget
      : focused instanceof HTMLElement && target.contains(focused)
        ? focused
        : target;
  const context: Draft["context"] = {
    url: feedbackSource(window.location.href),
    appBuildId: feedback.appBuildId,
    screen: screen.value,
    state: screen.value.split("/").at(-1),
    fixture: fixture.value,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    element,
    selector: element
      ? `[data-design-element="${CSS.escape(element)}"]`
      : `[data-design-frame="${CSS.escape(frame)}"]`,
    point: mousePoint
      ? {
          x: event.clientX / window.innerWidth,
          y: event.clientY / window.innerHeight,
        }
      : undefined,
    scroll: mousePoint ? { x: window.scrollX, y: window.scrollY } : undefined,
    frame,
    side: "vue",
    mode: "product",
  };
  const entry: Draft = {
    key: crypto.randomUUID(),
    author: draft.value?.author ?? "",
    text: draft.value?.text ?? "",
    context,
  };
  opener.value = primaryTarget;
  draft.value = entry;
  submitError.value = "";
  threadLink.value = "";
  screenshot.value = undefined;
  captureState.value = "loading";
  await openPanel();
  try {
    const image = await designScreenshot(target);
    if (image && draft.value?.key === entry.key) {
      const screenshotData = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(image);
      });
      if (draft.value?.key === entry.key) {
        screenshot.value = image;
        draft.value.screenshotData = screenshotData;
      }
    }
  } catch {
    // Снимок необязателен. Текст и контекст остаются доступны для отправки.
    if (draft.value?.key === entry.key) {
      screenshot.value = undefined;
    }
  } finally {
    if (draft.value?.key === entry.key) {
      captureState.value = screenshot.value ? "ready" : "missing";
    }
  }
}

async function publishedRevision(showcase: string, revision: string) {
  if (revision) {
    return revision;
  }
  const response = await fetch(publicationUrl(showcase, "revisions.json"));
  if (!response.ok) {
    throw new Error("Не удалось определить опубликованную ревизию.");
  }
  const index = (await response.json()) as { latest?: string };
  return index.latest ?? "";
}

async function send() {
  const entry = draft.value;
  if (
    !entry?.author.trim() ||
    !entry.text.trim() ||
    !client ||
    !feedback ||
    submitting.value
  ) {
    return;
  }
  submitting.value = true;
  submitError.value = "";
  try {
    const revision =
      entry.revision ??
      (await publishedRevision(feedback.showcase, feedback.revision));
    if (!/^[a-f0-9]{64}$/u.test(revision)) {
      throw new Error("У витрины нет опубликованной ревизии для комментария.");
    }
    entry.revision = revision;
    const author = entry.author.trim();
    const text = entry.text.trim();
    if (
      entry.sent &&
      (entry.sent.author !== author || entry.sent.text !== text)
    ) {
      entry.key = crypto.randomUUID();
    }
    entry.sent = { author, text };
    const thread = await client.create(
      {
        author,
        text,
        context: { ...entry.context, showcaseRevision: revision },
      },
      entry.key,
      screenshot.value,
    );
    threadLink.value =
      designFrameUrl(
        props.options,
        entry.context.screen ?? entry.context.frame,
        {
          revision,
          thread: thread.id,
          fixture: entry.context.fixture,
          device:
            entry.context.viewport.width + "x" + entry.context.viewport.height,
        },
      ) ?? "";
    draft.value = undefined;
    screenshot.value = undefined;
    await nextTick();
    sentLink.value?.focus();
  } catch (error) {
    submitError.value =
      error instanceof Error
        ? error.message
        : "Не удалось отправить комментарий.";
  } finally {
    submitting.value = false;
  }
}

onMounted(restoreDraft);
// Окно Modal с contain: paint становится опорой для position: fixed, и панель
// закрывала бы его кнопки. Верхний слой отсчитывает место от экрана. Перенос
// в диалог и обратно закрывает popover, поэтому открываем его заново.
watch(
  [dock, modal],
  () => {
    if (dock.value?.isConnected && !dock.value.matches(":popover-open")) {
      dock.value.showPopover();
    }
  },
  { flush: "post" },
);
useMutationObserver(document.body, updateScreen, {
  childList: true,
  subtree: true,
  attributes: true,
  attributeFilter: ["data-design-screen", "data-design-fixture", "aria-modal"],
});
useEventListener(window, "click", pick, { capture: true });
useEventListener(window, "keydown", pick, { capture: true });
watch(draft, (value) => persistDraft(value), { deep: true });
watch(picking, (active, _, cleanup) => {
  if (active) {
    document.documentElement.setAttribute("data-design-picking", "");
    cleanup(() =>
      document.documentElement.removeAttribute("data-design-picking"),
    );
  }
});
</script>

<template>
  <Teleport :to="modal ?? 'body'">
    <aside
      v-if="screen"
      ref="dock"
      class="design-inspector"
      popover="manual"
      data-design-ui
      aria-label="Инструменты OpenDesign"
    >
      <nav aria-label="Витрина дизайна">
        <a
          v-if="screenLink"
          :href="screenLink"
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Открыть экран в OpenDesign"
          @click="picking = false"
          >OpenDesign ↗</a
        >
        <a
          v-if="options.editor"
          :href="options.editor"
          target="_blank"
          rel="noopener noreferrer"
          >Редактор ↗</a
        >
        <button
          ref="pickAction"
          type="button"
          :aria-pressed="picking"
          :disabled="submitting"
          @click="togglePicking"
        >
          {{ picking ? "Отменить выбор" : "Выбрать компонент" }}
        </button>
        <button
          v-if="feedback && screenTarget"
          type="button"
          :disabled="submitting"
          @click="beginFeedback(screenTarget, $event, true)"
        >
          Комментировать экран
        </button>
        <button v-if="draft && !panelOpen" type="button" @click="openPanel">
          Черновик
        </button>
      </nav>
      <p v-if="picking" role="status">
        Нажмите на выделенный компонент или выберите его клавишей Enter.
      </p>
      <p v-else-if="pickHint" role="status">{{ pickHint }}</p>
      <form
        v-if="panelOpen && draft"
        aria-label="Комментарий к интерфейсу"
        @submit.prevent="send"
      >
        <p>{{ draft.context.frame }}</p>
        <a
          v-if="elementLink"
          :href="elementLink"
          target="_blank"
          rel="noopener noreferrer"
          >Открыть фрейм элемента ↗</a
        >
        <label
          >Имя
          <input
            v-model="draft.author"
            maxlength="120"
            required
            :disabled="submitting"
        /></label>
        <label
          >Комментарий
          <textarea
            ref="comment"
            v-model="draft.text"
            maxlength="4000"
            rows="3"
            required
            :disabled="submitting"
          />
        </label>
        <p role="status">
          {{
            captureState === "loading"
              ? "Готовим снимок…"
              : captureState === "ready"
                ? "Снимок будет приложен."
                : "Комментарий будет отправлен без снимка."
          }}
        </p>
        <p v-if="submitError" role="alert">{{ submitError }}</p>
        <div>
          <button
            type="submit"
            :disabled="submitting || captureState === 'loading'"
          >
            {{ submitError ? "Повторить отправку" : "Отправить" }}
          </button>
          <button type="button" :disabled="submitting" @click="closePanel">
            Закрыть
          </button>
        </div>
      </form>
      <div v-if="panelOpen && threadLink" role="status">
        <a
          ref="sentLink"
          :href="threadLink"
          target="_blank"
          rel="noopener noreferrer"
          >Открыть созданный тред ↗</a
        >
        <button type="button" @click="closePanel">Закрыть</button>
      </div>
    </aside>
  </Teleport>
</template>

<style lang="scss" scoped>
.design-inspector {
  position: fixed;
  inset: auto;
  inset-inline-end: max(var(--spacing-05), env(safe-area-inset-right));
  bottom: max(var(--spacing-05), env(safe-area-inset-bottom));
  margin: 0;
  display: flex;
  align-items: flex-start;
  flex-direction: column;
  max-width: calc(100vw - 2 * var(--spacing-05));
  max-height: 85dvh;
  overflow: auto;
  gap: var(--spacing-01);
  padding: var(--spacing-02);
  border: 1px solid var(--divider-default-color);
  border-radius: $radius-large;
  background: var(--background-light-color);
  box-shadow: var(--shadow-02);
  @include typography(h-st-1);

  a,
  button {
    appearance: none;
    border: 0;
    padding: var(--spacing-04) var(--spacing-05);
    border-radius: $radius-medium;
    color: var(--text-primary-color);
    background: transparent;
    font: inherit;
    text-decoration: none;
    cursor: pointer;

    &:hover,
    &[aria-pressed="true"] {
      color: var(--primary-dark-color);
      background: var(--primary-light-color);
    }
    &:focus-visible {
      @include focus-ring;
    }
  }
  button {
    color: var(--text-secondary-color);
  }
  nav {
    display: flex;
    flex-wrap: wrap;
  }
  form {
    display: grid;
    gap: var(--spacing-03);
    box-sizing: border-box;
    width: min(24rem, calc(100vw - 3 * var(--spacing-05)));
    padding: var(--spacing-05);
  }
  input,
  textarea {
    width: 100%;
    box-sizing: border-box;
    font: inherit;
  }
  textarea {
    resize: vertical;
  }
}
:global([data-design-picking] [data-design-frame]) {
  outline: 1px dashed var(--primary-main-color);
  outline-offset: 2px;
}
:global([data-design-picking] [data-design-frame]:is(:hover, :focus-within)) {
  outline: 2px solid var(--primary-main-color);
}
:global([data-design-picking] [data-design-frame]),
:global([data-design-picking] [data-design-frame] *) {
  cursor: crosshair;
}
</style>
