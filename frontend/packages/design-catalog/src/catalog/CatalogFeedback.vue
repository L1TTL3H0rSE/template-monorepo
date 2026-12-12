<script setup lang="ts">
import {
  computed,
  nextTick,
  onMounted,
  onScopeDispose,
  ref,
  shallowRef,
  useId,
  useTemplateRef,
  watch,
} from "vue";

import { designScreenshot } from "../designScreenshot";
import {
  createFeedbackClient,
  feedbackFrame,
  feedbackSource,
  type FeedbackContext,
  type FeedbackStatus,
  type FeedbackThread,
} from "../feedback";
import { catalogFrameHash } from "../urls";
import {
  feedbackPin,
  feedbackSurfaces,
  pickFeedbackElement,
  surfaceScroll,
  surfaceViewport,
  usesDocumentScroll,
  type FeedbackSurface,
} from "./feedbackFrames";
import { feedbackLink, statusNames } from "./feedbackLink";
import { taskThreadLink } from "./threadTask";

type Draft = {
  context: FeedbackContext;
  screenshot?: Blob;
  capture: "pending" | "ready" | "failed";
  key: string;
};

const props = defineProps<{
  frame: string;
  state: string;
  revision: string;
  fixture?: string;
  defaultFixture?: string;
  device: string;
  base: string;
  host?: HTMLElement | null;
  mode: string;
}>();

const sideNames = { html: "HTML", vue: "Vue" };
const panelId = useId();
const draftText = useTemplateRef<HTMLTextAreaElement>("draft-text");
const pickAction = useTemplateRef<HTMLButtonElement>("pick-action");
const threadHeading = useTemplateRef<HTMLHeadingElement>("thread-heading");

const panel = ref(false);
const picking = ref(false);
const loading = ref(false);
const saving = ref(false);
const loadError = ref("");
const actionError = ref("");
const copyStatus = ref("");
const pickHint = ref("");
const reload = ref(0);
const threads = shallowRef<FeedbackThread[]>([]);
const surfaces = shallowRef<FeedbackSurface[]>([]);
const pins = shallowRef<
  { thread: FeedbackThread; left: number; top: number }[]
>([]);
const pinReasons = shallowRef<Record<string, string>>({});
const threadId = ref("");
const linkedThread = shallowRef<FeedbackThread>();

const draft = shallowRef<Draft>();
const author = ref("");
const text = ref("");
const opener = shallowRef<HTMLElement>();
const replies = ref<Record<string, string>>({});
const previous = new Map<
  string,
  { key: string; author: string; text: string }
>();
let animation = 0;

const client = computed(() => createFeedbackClient(props.base));
const hasContext = computed(
  () => !!(props.base && props.revision && props.frame),
);
const currentFixture = computed(() => props.fixture ?? props.defaultFixture);

const activeThread = computed(
  () =>
    threads.value.find((thread) => thread.id === threadId.value) ??
    linkedThread.value,
);
const activePinReason = computed(() => {
  const context = activeThread.value?.context;
  if (!context) {
    return;
  }
  if (
    feedbackFrame(context) !== props.frame ||
    (context.mode !== "product" && props.state && context.state !== props.state)
  ) {
    return "Метка относится к другому состоянию или ревизии.";
  }
  if (threadFixture(context) !== currentFixture.value) {
    return "Метка относится к другому набору данных или данных для воспроизведения нет.";
  }
  if (context.showcaseRevision !== props.revision) {
    if (!context.element) {
      return "У замечания из другой ревизии нет метки элемента. Сверьте место вручную.";
    }
    return (
      pinReasons.value[threadId.value] ??
      (pins.value.some((pin) => pin.thread.id === threadId.value)
        ? "Метка найдена в новой ревизии. Исходная версия доступна по прямой ссылке."
        : "Метка в этой версии пока не найдена.")
    );
  }
  return pinReasons.value[threadId.value];
});

function message(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Сервис комментариев недоступен.";
}

function updatePins() {
  cancelAnimationFrame(animation);
  animation = requestAnimationFrame(() => {
    const result: typeof pins.value = [];
    const reasons: typeof pinReasons.value = {};
    const linked = linkedThread.value;
    const candidates =
      linked?.context.element && feedbackFrame(linked.context) === props.frame
        ? [...threads.value, linked]
        : threads.value;
    for (const thread of candidates) {
      const surface = surfaces.value.find(
        (candidate) => candidate.side === thread.context.side,
      );
      if (threadFixture(thread.context) !== currentFixture.value) {
        continue;
      }
      const placement = surface && feedbackPin(surface, thread.context);
      if (placement?.pin) {
        result.push({ thread, ...placement.pin });
      } else {
        reasons[thread.id] =
          placement?.reason ?? "Откройте сторону, где оставили метку.";
      }
    }
    pins.value = result;
    pinReasons.value = reasons;
  });
}

function fromHash() {
  threadId.value =
    new URLSearchParams(location.hash.slice(1)).get("thread") ?? "";
  if (threadId.value) {
    panel.value = true;
  }
}

function cancelPick(event: KeyboardEvent) {
  if (picking.value && !event.isComposing && event.key === "Escape") {
    event.preventDefault();
    event.stopImmediatePropagation();
    togglePicking();
    pickAction.value?.focus({ preventScroll: true });
  }
}

function escapeFeedback(event: KeyboardEvent) {
  cancelPick(event);
  if (
    event.key === "Escape" &&
    !event.isComposing &&
    draft.value &&
    !saving.value &&
    event.target instanceof Node &&
    draftText.value?.form?.contains(event.target)
  ) {
    event.preventDefault();
    closeDraft();
  }
}

function togglePicking() {
  picking.value = !picking.value;
  pickHint.value = "";
}

function threadFixture(context: FeedbackContext) {
  return (
    context.fixture ??
    (context.mode === "product" ? undefined : props.defaultFixture)
  );
}

function showsThread(context: FeedbackContext) {
  return (
    context.showcaseRevision === props.revision &&
    feedbackFrame(context) === props.frame &&
    (context.mode === "product" ||
      !props.state ||
      context.state === props.state) &&
    (!context.fixture || threadFixture(context) === currentFixture.value)
  );
}

function threadUrl(thread: FeedbackThread) {
  return feedbackLink(location.href, thread);
}

function selectThread(thread: FeedbackThread) {
  const url = new URL(location.href);
  const params = new URLSearchParams(url.hash.slice(1));
  params.set("thread", thread.id);
  url.hash = params.toString();
  history.replaceState(history.state, "", url);
  threadId.value = thread.id;
  panel.value = true;
  actionError.value = "";
  copyStatus.value = "";
}

function remember(key: string, value: string) {
  const prior = previous.get(key);
  const entry = {
    author: author.value.trim(),
    text: value.trim(),
    key: crypto.randomUUID(),
  };
  if (prior?.author === entry.author && prior.text === entry.text) {
    return prior;
  }
  previous.set(key, entry);
  return entry;
}

function renderThread(thread: FeedbackThread) {
  if (showsThread(thread.context)) {
    const rest = threads.value.filter((existing) => existing.id !== thread.id);
    threads.value = [thread, ...rest];
  } else {
    linkedThread.value = thread;
  }
}

async function copyThread(thread: FeedbackThread) {
  try {
    await navigator.clipboard.writeText(threadUrl(thread));
    copyStatus.value = "Ссылка скопирована.";
  } catch {
    copyStatus.value = "Вы можете скопировать адрес прямой ссылки вручную.";
  }
}

async function copyTask(thread: FeedbackThread) {
  try {
    await navigator.clipboard.writeText(
      taskThreadLink(location.href, __DESIGN_PROJECT__, thread),
    );
    copyStatus.value =
      "Вставьте ссылку в локальной витрине в разделе «Задача агенту» → «Из замечания». Содержание обсуждения осталось здесь.";
  } catch {
    copyStatus.value =
      "Ссылку для задачи скопировать не удалось. Передайте агенту ID треда и кадра вручную.";
  }
}

async function startDraft(
  surface: FeedbackSurface,
  target = surface.document.body,
  event?: MouseEvent,
  source?: HTMLElement,
) {
  if (draft.value || !hasContext.value) {
    return;
  }
  const viewport = surfaceViewport(surface);
  if (!viewport.width || !viewport.height) {
    return;
  }
  const key = crypto.randomUUID();
  const element = target.dataset.designElement;
  const shownScreen = surface.document.querySelector<HTMLElement>(
    "[data-design-screen]",
  );
  const frame =
    (props.frame.startsWith("screens/") && shownScreen?.dataset.designScreen) ||
    props.frame;
  if (currentFixture.value && shownScreen?.dataset.designFixture === "") {
    actionError.value =
      "Фикстура изменилась во фрейме. Перезагрузите страницу, чтобы оставить комментарий на исходных данных.";
    picking.value = false;
    panel.value = true;
    return;
  }
  const mousePoint = event && usesDocumentScroll(surface, target);
  const context: FeedbackContext = {
    showcaseRevision: props.revision,
    frame,
    state: frame === props.frame ? props.state : frame.split("/").at(-1),
    fixture: currentFixture.value,
    side: surface.side,
    mode: props.mode,
    viewport,
    element,
    selector: element
      ? `[data-design-element="${CSS.escape(element)}"]`
      : undefined,
    point: mousePoint
      ? {
          x: Math.max(0, Math.min(1, event.clientX / viewport.width)),
          y: Math.max(0, Math.min(1, event.clientY / viewport.height)),
        }
      : undefined,
    scroll: mousePoint ? surfaceScroll(surface) : undefined,
  };
  draft.value = { context, capture: "pending", key };
  text.value = "";
  picking.value = false;
  pickHint.value = "";
  panel.value = true;
  actionError.value = "";
  opener.value = source;
  await nextTick();
  draftText.value?.focus();
  let screenshot: Blob | undefined;
  try {
    screenshot = await designScreenshot(target);
  } catch {
    // Снимок необязателен: сохраняем текст и положение замечания.
  }
  if (draft.value?.key === key) {
    draft.value = {
      context,
      key,
      screenshot,
      capture: screenshot ? "ready" : "failed",
    };
  }
}

async function closeDraft() {
  draft.value = undefined;
  actionError.value = "";
  await nextTick();
  if (opener.value?.isConnected) {
    opener.value.focus({ preventScroll: true });
    if (opener.value.ownerDocument.activeElement === opener.value) {
      return;
    }
  }
  pickAction.value?.focus({ preventScroll: true });
}

async function send() {
  const entry = draft.value;
  if (
    !entry ||
    saving.value ||
    entry.capture === "pending" ||
    !author.value.trim() ||
    !text.value.trim()
  ) {
    return;
  }
  saving.value = true;
  actionError.value = "";
  const payload = remember(entry.key, text.value);
  try {
    const thread = await client.value.create(
      {
        author: payload.author,
        text: payload.text,
        context: entry.context,
      },
      payload.key,
      entry.screenshot,
    );
    selectThread(thread);
    renderThread(thread);
    previous.delete(entry.key);
    draft.value = undefined;
    text.value = "";
    if (feedbackFrame(thread.context) !== props.frame) {
      location.hash = new URL(threadUrl(thread)).hash;
    }
    await nextTick();
    threadHeading.value?.focus({ preventScroll: true });
  } catch (error) {
    actionError.value = message(error);
  } finally {
    saving.value = false;
  }
}

async function reply(thread: FeedbackThread) {
  const value = replies.value[thread.id];
  if (saving.value || !author.value.trim() || !value?.trim()) {
    return;
  }
  saving.value = true;
  actionError.value = "";
  const payload = remember(thread.id, value);
  try {
    const comment = await client.value.comment(
      thread.id,
      {
        author: payload.author,
        text: payload.text,
      },
      payload.key,
    );
    const comments = thread.comments.some(
      (existing) => existing.id === comment.id,
    )
      ? thread.comments
      : [...thread.comments, comment];
    renderThread({ ...thread, comments });
    delete replies.value[thread.id];
    previous.delete(thread.id);
  } catch (error) {
    actionError.value = message(error);
  } finally {
    saving.value = false;
  }
}

async function changeStatus(thread: FeedbackThread, event: Event) {
  const select = event.target as HTMLSelectElement;
  const status = select.value as FeedbackStatus;
  if (saving.value || thread.status === status) {
    return;
  }
  saving.value = true;
  actionError.value = "";
  try {
    renderThread(await client.value.setStatus(thread.id, status));
  } catch (error) {
    select.value = thread.status;
    actionError.value = message(error);
  } finally {
    saving.value = false;
  }
}

watch(
  [
    () => props.base,
    () => props.revision,
    () => props.frame,
    () => props.state,
    currentFixture,
    reload,
  ],
  async ([, revision, frame, state], _, onCleanup) => {
    fromHash();
    threads.value = [];
    linkedThread.value = undefined;
    loadError.value = "";
    actionError.value = "";
    picking.value = false;
    if (!hasContext.value) {
      return;
    }
    let active = true;
    onCleanup(() => {
      active = false;
    });
    loading.value = true;
    try {
      const result = await client.value.list(revision, { frame, state });
      if (active) {
        threads.value = result.filter(({ context }) => showsThread(context));
      }
    } catch (error) {
      if (active) {
        loadError.value = message(error);
      }
    } finally {
      if (active) {
        loading.value = false;
      }
    }
  },
  { immediate: true },
);

watch(
  [threadId, threads, loading],
  async ([id, list, pending], _, onCleanup) => {
    linkedThread.value = undefined;
    if (
      !id ||
      pending ||
      list.some((thread) => thread.id === id) ||
      !hasContext.value
    ) {
      return;
    }
    let active = true;
    onCleanup(() => {
      active = false;
    });
    try {
      const thread = await client.value.thread(id);
      if (active) {
        const requestedFrame = new URLSearchParams(location.hash.slice(1)).get(
          "frame",
        );
        if (
          thread.context.mode === "product" &&
          requestedFrame === thread.context.frame &&
          requestedFrame !== feedbackFrame(thread.context)
        ) {
          location.replace(threadUrl(thread));
        } else {
          renderThread(thread);
        }
      }
    } catch (error) {
      if (active) {
        actionError.value = message(error);
      }
    }
  },
);

watch(
  () => props.host,
  (host, _, onCleanup) => {
    surfaces.value = [];
    if (!host) {
      return;
    }
    const sync = () => {
      surfaces.value = feedbackSurfaces(host);
    };
    const observer = new MutationObserver(sync);
    observer.observe(host, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["src", "data-feedback-side"],
    });
    host.addEventListener("load", sync, true);
    window.addEventListener("resize", updatePins);
    window.addEventListener("scroll", updatePins, true);
    sync();
    onCleanup(() => {
      observer.disconnect();
      host.removeEventListener("load", sync, true);
      window.removeEventListener("resize", updatePins);
      window.removeEventListener("scroll", updatePins, true);
    });
  },
  { immediate: true, flush: "post" },
);

watch([surfaces, picking], ([items, armed], _, onCleanup) => {
  const resize = new ResizeObserver(updatePins);
  onCleanup(() => resize.disconnect());
  for (const surface of items) {
    const { frame, document } = surface;
    resize.observe(frame);
    const observer = new MutationObserver(updatePins);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
    });

    function pick(event: MouseEvent | KeyboardEvent) {
      if (!picking.value || draft.value) {
        return;
      }
      const keyboard = "key" in event;
      if (
        keyboard &&
        (event.key !== "Enter" || event.isComposing || event.repeat)
      ) {
        cancelPick(event);
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      const target = pickFeedbackElement(surface, event.target);
      const modal = document.querySelector(
        '[role="dialog"][aria-modal="true"]',
      );
      if (modal && !modal.contains(target)) {
        pickHint.value = "Выберите место внутри открытого диалога.";
        return;
      }
      if (keyboard && !target.dataset.designElement) {
        pickHint.value =
          "У элемента нет метки. Выберите размеченный элемент или оставьте комментарий ко всему фрейму.";
        return;
      }
      const focused = document.activeElement;
      const source =
        focused instanceof document.defaultView!.HTMLElement
          ? focused
          : undefined;
      startDraft(
        surface,
        target,
        !keyboard && event.detail > 0 ? event : undefined,
        source,
      );
    }
    document.addEventListener("scroll", updatePins, true);
    document.addEventListener("load", updatePins, true);
    if (armed) {
      document.addEventListener("click", pick, true);
      document.addEventListener("keydown", pick, true);
    }
    onCleanup(() => {
      observer.disconnect();
      document.removeEventListener("scroll", updatePins, true);
      document.removeEventListener("load", updatePins, true);
      document.removeEventListener("click", pick, true);
      document.removeEventListener("keydown", pick, true);
    });
  }
  updatePins();
});
watch([threads, linkedThread], updatePins);

onMounted(() => {
  fromHash();
  window.addEventListener("hashchange", fromHash);
  window.addEventListener("keydown", escapeFeedback);
});
onScopeDispose(() => {
  cancelAnimationFrame(animation);
  window.removeEventListener("hashchange", fromHash);
  window.removeEventListener("keydown", escapeFeedback);
});
</script>

<template>
  <section
    v-if="hasContext"
    class="catalog-feedback"
    aria-label="Комментарии к витрине"
    data-design-ui
  >
    <div class="catalog-feedback__toolbar">
      <button
        type="button"
        :aria-expanded="panel"
        :aria-controls="panelId"
        @click="panel = !panel"
      >
        Комментарии <span v-if="threads.length">({{ threads.length }})</span>
      </button>
      <button
        v-if="surfaces.length"
        ref="pick-action"
        type="button"
        :aria-pressed="picking"
        :disabled="!!draft"
        @click="togglePicking"
      >
        {{ picking ? "Отменить выбор" : "Отметить место" }}
      </button>
    </div>
    <p v-if="picking" class="catalog-feedback__hint" role="status">
      {{
        pickHint ||
        "Нажмите на место в HTML или Vue либо выберите размеченный элемент клавишей Enter."
      }}
    </p>
    <div v-show="panel" :id="panelId" class="catalog-feedback__panel">
      <div v-if="!draft" class="catalog-feedback__toolbar">
        <button
          v-for="surface in surfaces"
          :key="surface.side"
          type="button"
          @click="
            startDraft(
              surface,
              undefined,
              undefined,
              $event.currentTarget as HTMLElement,
            )
          "
        >
          Комментарий к {{ sideNames[surface.side] }}
        </button>
      </div>
      <p v-if="loadError" role="alert">{{ loadError }}</p>
      <button v-if="loadError" type="button" @click="reload++">
        Обновить комментарии
      </button>
      <p v-else-if="loading" role="status">Загружаем комментарии…</p>
      <p v-else-if="!threads.length && !activeThread">
        У этого состояния пока нет комментариев.
      </p>
      <ul v-if="threads.length" class="catalog-feedback__threads">
        <li v-for="thread in threads" :key="thread.id">
          <button
            type="button"
            :aria-pressed="threadId === thread.id"
            @click="selectThread(thread)"
          >
            {{ sideNames[thread.context.side] }} ·
            {{ statusNames[thread.status] }} · {{ thread.comments[0]?.text }}
          </button>
        </li>
      </ul>

      <form v-if="draft" class="catalog-feedback__form" @submit.prevent="send">
        <h3>Новый комментарий · {{ sideNames[draft.context.side] }}</h3>
        <label
          >Имя
          <input v-model="author" required maxlength="80" :disabled="saving"
        /></label>
        <label
          >Комментарий
          <textarea
            ref="draft-text"
            v-model="text"
            required
            maxlength="6000"
            :disabled="saving"
          />
        </label>
        <p v-if="draft.capture === 'pending'" role="status">Готовим снимок…</p>
        <p v-else-if="draft.capture === 'ready'" role="status">
          Снимок приложен.
        </p>
        <p v-else role="status">
          Снимок недоступен. Комментарий можно отправить без него.
        </p>
        <div class="catalog-feedback__toolbar">
          <button
            type="submit"
            :disabled="saving || draft.capture === 'pending'"
          >
            {{ saving ? "Отправляем…" : "Отправить" }}
          </button>
          <button type="button" :disabled="saving" @click="closeDraft">
            Отмена
          </button>
        </div>
      </form>

      <article v-if="activeThread && !draft" class="catalog-feedback__thread">
        <h3 ref="thread-heading" tabindex="-1">
          Тред · {{ sideNames[activeThread.context.side] }}
        </h3>
        <p>
          {{ feedbackFrame(activeThread.context) }} ·
          {{ activeThread.context.viewport.width }}×{{
            activeThread.context.viewport.height
          }}
          <template v-if="activeThread.context.fixture">
            · {{ activeThread.context.fixture }}</template
          >
        </p>
        <p v-if="feedbackSource(activeThread.context.url)">
          <a :href="feedbackSource(activeThread.context.url)" rel="noreferrer"
            >Открыть исходный экран</a
          >
        </p>
        <p v-if="activeThread.context.appBuildId">
          Сборка приложения · {{ activeThread.context.appBuildId }}
        </p>
        <p v-if="activeThread.context.element">
          Элемент · {{ activeThread.context.element }}
        </p>
        <p
          v-if="
            feedbackFrame(activeThread.context) !== activeThread.context.frame
          "
        >
          <a :href="catalogFrameHash(activeThread.context.frame)"
            >Открыть фрейм компонента</a
          >
        </p>
        <p v-if="activePinReason">{{ activePinReason }}</p>
        <label>
          Статус
          <select
            :value="activeThread.status"
            :disabled="saving"
            @change="changeStatus(activeThread, $event)"
          >
            <option
              v-for="(label, status) in statusNames"
              :key="status"
              :value="status"
            >
              {{ label }}
            </option>
          </select>
        </label>
        <div class="catalog-feedback__toolbar">
          <a :href="threadUrl(activeThread)">Прямая ссылка</a>
          <button type="button" @click="copyThread(activeThread)">
            Копировать ссылку
          </button>
          <button type="button" @click="copyTask(activeThread)">
            Скопировать для задачи
          </button>
        </div>
        <p v-if="copyStatus" role="status">{{ copyStatus }}</p>
        <ol class="catalog-feedback__messages">
          <li v-for="comment in activeThread.comments" :key="comment.id">
            <strong>{{ comment.author }}</strong>
            <time :datetime="comment.createdAt">{{
              new Date(comment.createdAt).toLocaleString("ru-RU")
            }}</time>
            <p>{{ comment.text }}</p>
            <a
              v-if="comment.attachmentId"
              :href="client.attachmentUrl(comment.attachmentId)"
            >
              <img
                :src="client.attachmentUrl(comment.attachmentId)"
                alt="Снимок к комментарию"
                loading="lazy"
              />
            </a>
          </li>
        </ol>
        <form
          class="catalog-feedback__form"
          @submit.prevent="reply(activeThread)"
        >
          <label
            >Имя
            <input v-model="author" required maxlength="80" :disabled="saving"
          /></label>
          <label
            >Ответ
            <textarea
              v-model="replies[activeThread.id]"
              required
              maxlength="6000"
              :disabled="saving"
            />
          </label>
          <button type="submit" :disabled="saving">
            {{ saving ? "Отправляем…" : "Ответить" }}
          </button>
        </form>
      </article>
      <p v-if="actionError" role="alert">{{ actionError }}</p>
    </div>
    <Teleport to="body">
      <button
        v-for="pin in pins"
        :key="pin.thread.id"
        type="button"
        data-design-ui
        class="catalog-feedback__pin"
        :style="{ left: `${pin.left}px`, top: `${pin.top}px` }"
        :aria-label="`Комментарий · ${sideNames[pin.thread.context.side]} · ${pin.thread.comments[0]?.text ?? ''}`"
        :aria-pressed="threadId === pin.thread.id"
        @click="selectThread(pin.thread)"
      >
        {{ pin.thread.comments.length }}
      </button>
    </Teleport>
  </section>
</template>

<style scoped lang="scss">
.catalog-feedback {
  display: grid;
  gap: var(--space-toolbar);
  color: var(--ink);
  min-width: 0;
  overflow-wrap: anywhere;

  button,
  input,
  textarea,
  select {
    font: inherit;
    color: inherit;
    border: 1px solid var(--line);
    border-radius: var(--space-control);
    background: var(--surface);
    padding: var(--space-tight) var(--space-control);
  }

  button:not(:disabled) {
    cursor: pointer;
  }

  button:is(:hover, [aria-pressed="true"]):not(:disabled) {
    border-color: var(--accent);
    background: var(--accent-soft);
  }

  button:disabled {
    color: var(--muted);
  }

  label {
    display: grid;
    gap: var(--space-tight);
  }

  textarea {
    width: 100%;
    min-height: 5rem;
    resize: vertical;
  }

  h3,
  ul,
  ol,
  p {
    margin: 0;
  }

  &__toolbar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--space-control);
  }

  &__panel,
  &__thread,
  &__form {
    display: grid;
    min-width: 0;
    gap: var(--space-toolbar);
  }

  &__panel {
    padding: var(--space-toolbar);
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--space-toolbar);
  }

  &__hint,
  time {
    color: var(--muted);
  }

  &__threads,
  &__messages {
    list-style: none;
    padding: 0;
  }

  &__threads {
    display: grid;
    gap: var(--space-tight);

    button {
      width: 100%;
      text-align: start;
    }
  }

  &__messages {
    li {
      display: grid;
      gap: var(--space-tight);
      padding-block: var(--space-control);
      border-block-start: 1px solid var(--line);
    }
    p {
      white-space: pre-wrap;
    }
    img {
      display: block;
      max-inline-size: min(100%, 22rem);
      max-block-size: 15rem;
      object-fit: contain;
    }
  }

  &__pin {
    position: fixed;
    z-index: 3;
    min-width: 2rem;
    min-height: 2rem;
    transform: translate(-50%, -50%);
    border: 2px solid var(--surface);
    border-radius: 50%;
    background: var(--accent);
    color: var(--surface);
    font: inherit;
    font-weight: 700;
    cursor: pointer;

    &[aria-pressed="true"] {
      color: var(--ink);
      background: var(--accent-soft);
      border-color: var(--accent);
    }
  }
}
</style>
