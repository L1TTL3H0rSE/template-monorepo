<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  onMounted,
  onScopeDispose,
  reactive,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from "vue";

import {
  boardOptions,
  boardPaths,
  boardTaskSource,
  parseBoard,
  planBoardChange,
  previewFor,
  type Board,
  type BoardItem,
} from "./board";
import BoardFrame from "./BoardFrame.vue";
import { sendDraft } from "./sendDraft";
import { catalogStates, type CatalogState } from "./states";
import { isolatedArtifactHref } from "../artifact-preview";
import { concepts, layouts } from "../authoring/layouts";
import type { CatalogSection } from "../model";
import { checkedProfiles, type CaptureProfile } from "../profiles";
import type { Viewports, Viewport } from "../viewports";

const props = defineProps<{
  pendingKey: string;
  states: CatalogState[];
  current: Omit<BoardItem, "key" | "side">;
  currentTitle: string;
  sides: ("html" | "vue")[];
  projectRoot: string;
  viewports: Viewports;
  initial?: { title: string; entries: string[] };
  revision?: string;
  reference?: string;
  publishedRoot?: URL;
}>();
const emit = defineEmits<{ close: []; create: []; task: [card: BoardItem] }>();

const dialog = useTemplateRef("dialog");
const development = __DESIGN_DEV__;
const Choice = __DESIGN_DEV__
  ? defineAsyncComponent(() => import("./CatalogChoice.vue"))
  : undefined;
const CatalogTokens = __DESIGN_DEV__
  ? defineAsyncComponent(() => import("./CatalogTokens.vue"))
  : undefined;
const input = useTemplateRef("upload");

const message = ref("");
const problem = ref("");
const initial = props.initial;
const storage =
  "opendesign:board:1:" +
  __DESIGN_PROJECT__ +
  ":" +
  (props.revision ?? location.pathname);
const stored = ref<{ key: string; title: string }[]>([]);
const localKey = ref("");
const setting = ref("");

const board = ref<Board>({
  version: 1,
  title: "Доска макетов",
  app: __DESIGN_PROJECT__,
  items: [],
});
const historical = shallowRef(new Map<string, CatalogState[]>());
const archivedProfiles = new Map<string, CaptureProfile[]>();
const failed = reactive(new Set<string>());
const controller = new AbortController();
const loaded = new Set<string>();
const digests = reactive(new Map<string, Promise<{ hash: string }>>());

const paths = computed(() => boardPaths(props.current.id, props.states));
const pinned = computed(() => board.value.items.some((i) => i.revision));
const matching = computed(() =>
  board.value.items.find((i) => i.key === board.value.selected),
);
const selectedDraft = computed(() =>
  matching.value?.side === "html" &&
  !matching.value.revision &&
  matching.value.id.startsWith("prototypes/") &&
  props.states.some((s) => s.file === matching.value?.id)
    ? matching.value.id
    : undefined,
);

const previews = computed(() => board.value.items.map(preview));
const tokenTarget = computed(() => {
  const card = matching.value;
  if (!card || card.revision) {
    return;
  }
  const profile = cardProfile(card);
  if (card.profile && !profile) {
    return;
  }
  const htmlSource = preview({ ...card, side: "html" })?.src;
  const vueSource = preview({ ...card, side: "vue" })?.src;
  if (htmlSource || vueSource) {
    return {
      frame: card.id,
      htmlSource,
      vueSource,
      viewport: { width: card.width, height: card.height, profile },
    };
  }
  return undefined;
});

const sizeOptions = computed(() => props.viewports.options);
const settings = computed(() =>
  boardOptions(board.value.items, props.states, props.viewports),
);
const plan = computed(() => {
  const option = settings.value
    .flatMap((group) => group.options)
    .find((entry) => entry.id === setting.value);
  if (!option) {
    return;
  }
  return planBoardChange(
    board.value.items,
    props.states,
    option.change,
    previews.value.map((view) => view?.src),
    location.origin,
  );
});
const serialized = computed(() => JSON.stringify(board.value));
const hasShareLink = computed(() => {
  const url = new URL(location.pathname, location.href);
  // Текст заметок остаётся только в файле и у автора.
  const cards = board.value.items.map((item) => ({ ...item, note: undefined }));
  url.hash = new URLSearchParams({
    board: JSON.stringify({ ...board.value, items: cards }),
  }).toString();
  return url.href.length < 16000 ? url.href : "";
});

function cardProfile(item: BoardItem) {
  const profiles =
    item.revision && item.revision !== props.revision
      ? archivedProfiles.get(item.revision)
      : props.viewports.profiles;
  return profiles?.find((profile) => profile.id === item.profile);
}

function preview(item: BoardItem) {
  const historicalRevision =
    item.revision && item.revision !== props.revision
      ? item.revision
      : undefined;
  if (historicalRevision) {
    const source = historical.value.get(historicalRevision);
    if (!source || !props.publishedRoot) {
      return undefined;
    }
    const root = new URL(
      "rev/" + historicalRevision + "/",
      props.publishedRoot,
    );
    return previewFor(
      item,
      source,
      root,
      new URL("opendesign-build/frame.html", root),
      new URL("index.html", root),
    );
  }
  const view = previewFor(
    item,
    props.states,
    new URL(props.projectRoot, document.baseURI),
    new URL("frame.html", document.baseURI),
    new URL(location.pathname, location.href),
  );
  if (__DESIGN_ARTIFACT_ORIGIN__ && item.side === "html" && view) {
    const source = new URL(view.src);
    const directory = new URL(props.projectRoot, document.baseURI);
    view.src = isolatedArtifactHref(
      __DESIGN_ARTIFACT_ORIGIN__,
      source.pathname.slice(directory.pathname.length) + source.search,
    );
  }
  return view;
}

const shortId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");

function add(item: BoardItem) {
  if (board.value.items.length >= 48) {
    problem.value =
      "На доске уже 48 кадров. Сохраните её в файл и начните следующую.";
    return;
  }
  board.value.items.push(item);
  if (development && !item.revision && item.id.startsWith("prototypes/")) {
    void rememberDraft(item);
  }
}

function openTask(item: BoardItem) {
  try {
    boardTaskSource(item);
    if (item.profile && !cardProfile(item)) {
      throw new Error(
        "Сохранённый профиль больше не доступен для этого кадра.",
      );
    }
    emit("task", item);
    dialog.value?.close();
  } catch (reason) {
    problem.value = reason instanceof Error ? reason.message : String(reason);
  }
}
function addSelected(side: BoardItem["side"]) {
  const item = {
    ...props.current,
    revision:
      side === "html" ? (props.reference ?? props.revision) : props.revision,
    side,
    key: shortId(),
  };
  add(item);
  if (item.revision) {
    void loadArchive(item.revision);
  }
}
function addPath(event: Event) {
  const select = event.target as HTMLSelectElement;
  const path = paths.value.find((value) => value.id === select.value);
  select.value = "";
  if (!path) {
    return;
  }
  if (board.value.items.length + path.steps.length > 48) {
    problem.value = "Для этого пути нужно больше места. Начните новую доску.";
    return;
  }
  for (const step of path.steps) {
    add({
      key: shortId(),
      ...step,
      width: props.current.width,
      height: props.current.height,
      profile: props.current.profile,
      side: "html",
      revision: props.revision,
    });
  }
}
function resize(entry: BoardItem, viewport: Viewport) {
  entry.width = viewport.width;
  entry.height = viewport.height;
}
function applySetting() {
  const selected = plan.value;
  if (!selected) {
    return;
  }
  for (const index of selected.apply) {
    Object.assign(board.value.items[index]!, selected.change);
  }
}
function move(index: number, direction: number) {
  const list = board.value.items;
  list.splice(index + direction, 0, ...list.splice(index, 1));
}
function remove(item: BoardItem) {
  board.value.items = board.value.items.filter(
    (entry) => entry.key !== item.key,
  );
  if (board.value.selected === item.key) {
    board.value.selected = undefined;
  }
}
function load(source: string) {
  const result = parseBoard(source, __DESIGN_PROJECT__);
  if (props.revision && result.items.some((item) => !item.revision)) {
    throw new Error(
      "На опубликованной странице доступны только закреплённые версии. Откройте эту доску в разработке.",
    );
  }
  board.value = result;
  for (const item of result.items) {
    if (item.revision) {
      void loadArchive(item.revision);
    }
  }
}
function readLibrary() {
  const keys = Object.keys(localStorage).filter((key) =>
    key.startsWith(storage + ":"),
  );
  stored.value = keys.flatMap((key) => {
    try {
      const saved = parseBoard(localStorage.getItem(key)!, __DESIGN_PROJECT__);
      return [{ key, title: saved.title }];
    } catch {
      return [];
    }
  });
}
function openBoard(key: string) {
  if (key && !stored.value.some((entry) => entry.key === key)) {
    return;
  }
  if (key) {
    load(localStorage.getItem(key)!);
  } else {
    board.value = {
      version: 1,
      title: "Новая доска",
      app: __DESIGN_PROJECT__,
      items: [],
    };
  }
  localKey.value = key || storage + ":" + shortId();
  problem.value = "";
  message.value = "";
}

function download() {
  const file = new Blob([JSON.stringify(board.value, null, 2)], {
    type: "application/json",
  });
  const link = document.createElement("a");
  link.download = __DESIGN_PROJECT__ + ".board.json";
  link.href = URL.createObjectURL(file);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 500);
}

function close() {
  const url = new URL(location.href);
  const params = new URLSearchParams(url.hash.slice(1));
  if (params.has("board")) {
    params.delete("board");
    url.hash = params.toString();
    window.history.replaceState(window.history.state, "", url);
  }
  emit("close");
}
function chosen(file: string) {
  const url = new URL(location.href);
  url.hash = new URLSearchParams({ frame: file, side: "html" }).toString();
  location.replace(url.href);
  location.reload();
}

async function rememberDraft(item: BoardItem) {
  try {
    let request = digests.get(item.id);
    if (!request) {
      request = sendDraft<{ hash: string }>(
        { kind: "draft-hash", file: item.id },
        controller.signal,
      ).finally(() => digests.delete(item.id));
      digests.set(item.id, request);
    }
    const { hash } = await request;
    const active = board.value.items.find(
      (card) => card.key === item.key && card.id === item.id,
    );
    if (active) {
      active.draftHash = hash;
    }
  } catch {
    problem.value =
      "Не удалось зафиксировать версию черновика для задачи. Проверьте, остался ли файл в проекте.";
  }
}

async function loadArchive(version: string) {
  if (
    !props.publishedRoot ||
    loaded.has(version) ||
    version === props.revision
  ) {
    return;
  }
  loaded.add(version);
  try {
    const response = await fetch(
      new URL(
        "rev/" + version + "/__design_snapshot.json",
        props.publishedRoot,
      ),
      {
        signal: controller.signal,
        credentials: "omit",
        redirect: "error",
      },
    );
    const data = (await response.json()) as {
      app: string;
      schemaVersion: number;
      sections: CatalogSection[];
      viewports?: Viewports;
    };
    if (
      !response.ok ||
      data.app !== __DESIGN_PROJECT__ ||
      data.schemaVersion !== 1
    ) {
      throw new Error();
    }
    archivedProfiles.set(
      version,
      checkedProfiles(data.viewports?.profiles ?? []),
    );
    historical.value = new Map(historical.value).set(
      version,
      catalogStates(data.sections),
    );
  } catch {
    failed.add(version);
  }
}

async function importFile() {
  const file = input.value?.files?.[0];
  if (!file || !input.value) {
    return;
  }
  input.value.value = "";
  try {
    if (file.size > 800_000) {
      throw new Error("Слишком большой файл");
    }
    load(await file.text());
    localKey.value = storage + ":" + shortId();
    problem.value = "";
    message.value = "Доска открыта";
  } catch {
    problem.value = "Проверьте приложение, версии и формат файла доски.";
  }
}

onMounted(() => {
  dialog.value?.showModal();
  watch(localKey, () => {
    setting.value = "";
  });
  try {
    const shared = new URLSearchParams(location.hash.slice(1)).get("board");
    readLibrary();
    const saved = localStorage.getItem(storage);
    localKey.value = storage + ":" + shortId();
    if (initial) {
      board.value.title = initial.title;
      for (const device of ["desktop", "mobile"]) {
        const size = sizeOptions.value.find((option) => option.id === device);
        if (!size) {
          continue;
        }
        for (const [index, id] of initial.entries.entries()) {
          add({
            key: shortId(),
            id,
            title: concepts[index] ? layouts[concepts[index]] : initial.title,
            width: size.width,
            height: size.height,
            side: "html",
          });
        }
      }
    } else if (shared) {
      load(shared);
      message.value = "Открыта копия по ссылке.";
    } else if (saved && stored.value.some((entry) => entry.key === saved)) {
      openBoard(saved);
    } else {
      for (const side of props.sides) {
        addSelected(side);
      }
    }
  } catch {
    problem.value =
      "Не удалось восстановить доску. Проверьте проект и доступность версии.";
  }
  watch(
    [serialized, localKey],
    ([value, key]) => {
      try {
        parseBoard(value, __DESIGN_PROJECT__);
        if (!key) {
          return;
        }
        localStorage.setItem(key, value);
        localStorage.setItem(storage, key);
        const entry = stored.value.find((entry) => entry.key === key);
        if (entry) {
          entry.title = board.value.title;
        } else {
          stored.value.push({ key, title: board.value.title });
        }
      } catch {
        message.value =
          "Автосохранение недоступно. Проверьте название и скачайте доску.";
      }
    },
    { immediate: !problem.value },
  );
});
onScopeDispose(() => controller.abort());
</script>

<template>
  <dialog ref="dialog" class="board" aria-label="Доска макетов" @close="close">
    <header class="board__header" tabindex="-1">
      <input
        v-model="board.title"
        aria-label="Название доски"
        maxlength="160"
        placeholder="Название доски"
        required
      />
      <nav aria-label="Сохранение доски">
        <select
          :value="localKey"
          aria-label="Мои доски"
          @change="openBoard(($event.target as HTMLSelectElement).value)"
        >
          <option v-for="entry of stored" :key="entry.key" :value="entry.key">
            {{
              entry.key === localKey
                ? "Мои доски · " + stored.length
                : entry.title
            }}
          </option>
          <option value="">+ Пустая доска</option>
        </select>
        <a
          v-if="hasShareLink"
          :href="hasShareLink"
          target="_blank"
          rel="noopener"
          title="Открыть ссылку без личных заметок"
          >Ссылка ↗</a
        >
        <button type="button" @click="download">Скачать</button>
        <button type="button" @click="input?.click()">Из файла</button>
        <input
          ref="upload"
          type="file"
          aria-label="Выберите файл доски"
          accept=".json,application/json"
          hidden
          @change="importFile"
        />
        <button
          class="board__close"
          type="button"
          aria-label="Закрыть доску"
          @click="dialog?.close()"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24">
            <path d="M6 6l12 12M6 18 18 6" />
          </svg>
        </button>
      </nav>
    </header>
    <div class="board__tools">
      <p>{{ currentTitle }}</p>
      <button
        v-for="side in sides"
        :key="side"
        type="button"
        @click="addSelected(side)"
      >
        + {{ side === "html" ? "HTML" : "Vue" }} · {{ current.width }} ×
        {{ current.height }}
      </button>
      <button v-if="development" type="button" @click="emit('create')">
        Новый макет
      </button>
      <select
        v-if="paths.length"
        aria-label="Добавить путь пользователя"
        @change="addPath"
      >
        <option value="">+ Путь пользователя</option>
        <option v-for="flow of paths" :key="flow.id" :value="flow.id">
          {{ flow.title }} · {{ flow.steps.length }}
        </option>
      </select>
    </div>
    <p class="board__status" role="status">
      {{ board.items.length }} / 48 ·
      {{
        matching
          ? "Выбран вариант " + (board.items.indexOf(matching) + 1)
          : "Сохранение в этом браузере"
      }}
      {{ pinned ? " · Версии закреплены у отмеченных кадров" : "" }}
      <span v-if="board.items.length > 2">
        · При прокрутке невыбранные кадры вне экрана могут
        перезапуститься.</span
      >
      {{ message }}
    </p>
    <p v-if="problem" role="alert">{{ problem }}</p>
    <details
      v-if="board.items.length > 1"
      :key="localKey"
      class="board__settings"
    >
      <summary>Общие условия просмотра</summary>
      <div class="board__options">
        <select v-model="setting" aria-label="Общая настройка кадров">
          <option value="">Выберите настройку</option>
          <optgroup
            v-for="group of settings"
            :key="group.label"
            :label="group.label"
          >
            <option
              v-for="entry of group.options"
              :key="entry.id"
              :value="entry.id"
            >
              {{ entry.label }}
            </option>
          </optgroup>
        </select>
        <button
          type="button"
          :disabled="!plan?.apply.length"
          @click="applySetting"
        >
          Применить{{
            plan?.apply.length
              ? " · " + plan.apply.length + " из " + board.items.length
              : ""
          }}
        </button>
      </div>
      <div class="board__status" role="status">
        <p v-if="plan?.apply.length">
          Изменятся кадры {{ plan.apply.map((i) => i + 1).join(", ") }}.
          <template v-if="plan.reload"
            >При перезагрузке кадров несохранённый ввод сбросится.</template
          >
        </p>
        <p v-for="[reason, numbers] of plan?.reasons" :key="reason">
          {{ numbers.join(", ") }} — {{ reason }}.
        </p>
        <p v-if="plan?.change.profile && plan.apply.length">
          Часовой пояс, режим анимации, локаль браузера и плотность пикселей
          применяются при проверке.
        </p>
      </div>
    </details>
    <div v-if="development && matching" class="board__tools">
      <template v-if="matching.revision"
        >Историческая карточка доступна только для просмотра.</template
      >
      <template v-else-if="tokenTarget">
        <button
          type="button"
          :disabled="digests.has(matching.id)"
          @click="openTask(matching)"
        >
          Задача по выбранному кадру
        </button>
        <span>{{ matching.id }}</span>
      </template>
    </div>
    <CatalogTokens
      v-if="CatalogTokens && tokenTarget"
      v-bind="tokenTarget"
      sandbox-html
    />
    <details
      v-if="Choice && selectedDraft"
      :key="selectedDraft"
      class="board__choice"
    >
      <summary>
        Выбрать для реализации · {{ matching?.title ?? selectedDraft }}
      </summary>
      <Choice
        :pending-key="pendingKey"
        :file="selectedDraft"
        :title="board.title"
        @done="chosen"
      />
    </details>
    <div v-if="!board.items.length" class="board__empty">
      Откройте нужное состояние в каталоге и добавьте его на доску.
    </div>
    <ol class="board__grid">
      <li
        v-for="(card, i) of board.items"
        :key="card.key"
        :class="{ 'is-picked': board.selected === card.key }"
      >
        <header>
          <div class="board__meta">
            <strong>{{ i + 1 }} · {{ previews[i]?.title ?? card.id }}</strong>
            <small
              >{{ card.side === "vue" ? "Vue" : "HTML" }} ·
              {{
                card.revision?.slice(0, 10) ??
                (development ? "Рабочая копия" : "Текущая версия")
              }}
              {{
                card.profile
                  ? " · " + (cardProfile(card)?.label ?? card.profile)
                  : ""
              }}
              <template v-if="previews[i]?.fixtureLabel">
                · {{ previews[i]?.fixtureLabel }}
              </template>
              {{
                card.scenario
                  ? "· " + card.scenario + " · шаг " + card.through
                  : ""
              }}</small
            >
          </div>
          <button
            type="button"
            :aria-pressed="board.selected === card.key"
            @click="
              board.selected =
                board.selected === card.key ? undefined : card.key
            "
          >
            {{ board.selected === card.key ? "Выбран" : "Выбрать" }}
          </button>
        </header>
        <BoardFrame
          v-if="previews[i]"
          :key="previews[i]!.src"
          :item="card"
          :active="board.selected === card.key"
          :profile="cardProfile(card)"
          :title="previews[i]!.title"
          :src="previews[i]!.src"
        />
        <div v-else class="board__empty" role="status">
          {{
            card.revision &&
            publishedRoot &&
            card.revision !== revision &&
            !failed.has(card.revision) &&
            !historical.has(card.revision)
              ? "Загрузка версии…"
              : "Кадр недоступен в этом проекте или версии"
          }}
        </div>
        <div class="board__row">
          <select
            :aria-label="'Размер кадра ' + (i + 1)"
            :value="card.width + 'x' + card.height"
            @change="
              resize(
                card,
                sizeOptions.find(
                  (size) =>
                    size.width + 'x' + size.height ===
                    ($event.target as HTMLSelectElement).value,
                )!,
              )
            "
          >
            <option
              v-if="
                !sizeOptions.some(
                  (size) =>
                    size.width === card.width && size.height === card.height,
                )
              "
              :value="card.width + 'x' + card.height"
              disabled
            >
              {{ card.width }} × {{ card.height }}
            </option>
            <option
              v-for="size of sizeOptions"
              :key="size.id"
              :value="size.width + 'x' + size.height"
            >
              {{ size.width }} × {{ size.height }}
            </option>
          </select>
          <a
            v-if="previews[i]"
            :href="previews[i]!.href"
            target="_blank"
            rel="noopener"
            >Открыть ↗</a
          >
          <button
            type="button"
            :disabled="i === 0"
            aria-label="Передвинуть назад"
            @click="move(i, -1)"
          >
            ←
          </button>
          <button
            type="button"
            :disabled="i + 1 === board.items.length"
            aria-label="Передвинуть вперёд"
            @click="move(i, 1)"
          >
            →
          </button>
          <button
            type="button"
            aria-label="Дублировать кадр"
            @click="add({ ...card, key: shortId() })"
          >
            Копия
          </button>
          <button
            type="button"
            aria-label="Убрать с доски"
            @click="remove(card)"
          >
            Убрать
          </button>
        </div>
        <textarea
          v-model="card.note"
          rows="2"
          :aria-label="'Заметка к кадру ' + (i + 1)"
          placeholder="Добавить заметку"
          maxlength="1500"
        />
      </li>
    </ol>
  </dialog>
</template>

<style scoped lang="scss">
.board {
  color: var(--ink);
  background: var(--page);
  width: min(112rem, 97vw);
  height: 94dvh;
  max-width: 100%;
  max-height: 100%;
  border: 1px solid var(--line);
  padding: clamp(0.85rem, 2vw, 2rem);
  border-radius: 0.9rem;
  overscroll-behavior: contain;
  &::backdrop {
    background: rgb(26 21 41 / 34%);
  }
  &__header,
  nav,
  &__tools,
  &__options,
  &__row,
  li header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-tight);
  }
  &__header,
  li header {
    justify-content: space-between;
  }
  &__header {
    input {
      font: inherit;
      font-size: clamp(1.25rem, 2.6vw, 1.65rem);
      font-weight: 680;
      flex: 1;
      min-width: 0;
      border: 0;
      background: transparent;
      color: var(--ink);
    }
    nav {
      margin-left: auto;
    }
  }
  &__tools {
    margin-block: 1rem 0.5rem;
    border-block: 1px solid var(--line);
    padding-block: 0.75rem;
  }
  &__tools p {
    font-weight: 600;
    margin-right: 0.5rem;
  }
  &__tools button {
    color: var(--accent);
    background: var(--accent-soft);
  }
  &__choice summary,
  &__settings summary {
    margin-top: 0.5rem;
    color: var(--accent);
    cursor: pointer;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  &__settings {
    font-size: var(--caption-size);
    overflow-wrap: anywhere;
  }
  &__options {
    margin-block: var(--space-tight);
  }
  &__row {
    padding: 0.6rem;
  }
  &__row select {
    margin-inline-end: auto;
  }
  &__empty {
    padding: 2rem 1rem;
    text-align: center;
    color: var(--muted);
  }
  button,
  select,
  a {
    display: inline-flex;
    align-items: center;
    min-height: 2.1rem;
    padding: var(--space-tight) 0.6rem;
    border: 0;
    background: transparent;
    color: var(--accent);
    border-radius: 0.4rem;
    font-size: var(--caption-size);
    font-weight: 600;
    cursor: pointer;
  }
  button:disabled {
    opacity: 0.4;
    cursor: default;
  }
  button:enabled:hover,
  select:hover,
  a:hover {
    background: var(--accent-soft);
  }
  button[aria-pressed="true"],
  &__options button:enabled {
    color: var(--surface);
    background: var(--accent);
  }
  &__options button:enabled:hover {
    background: var(--ink);
  }
  select {
    min-width: 0;
    max-width: 100%;
    border: 1px solid var(--line);
    color: var(--ink);
    font-weight: 500;
  }
  &__status,
  small {
    color: var(--muted);
    font-size: var(--caption-size);
  }
  &__grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(25rem, 100%), 1fr));
    align-items: start;
    list-style: none;
    padding: 0;
    gap: 1rem;
    li {
      min-width: 0;
      min-height: 100%;
      border: 1px solid var(--line);
      border-radius: 0.8rem;
      background: var(--surface);
      overflow: clip;
    }
    li.is-picked {
      border-color: var(--accent);
      box-shadow: 0 0 0 1px var(--accent);
    }
    li header {
      flex-wrap: nowrap;
      padding: var(--space-toolbar);
    }
    textarea {
      display: block;
      padding: var(--space-toolbar);
      width: 100%;
      font: inherit;
      font-size: 0.88rem;
      resize: vertical;
      border: 0;
      border-top: 1px solid var(--line);
      color: var(--ink);
    }
    textarea:focus {
      outline-offset: -2px;
    }
  }
  &__meta {
    display: grid;
    min-width: 0;
    gap: 0.1rem;
    font-size: 0.95rem;
    overflow-wrap: anywhere;
  }
  &__meta strong {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  @media (max-width: 40rem) {
    &__header input {
      flex-basis: 100%;
    }
    &__header nav {
      width: 100%;
      justify-content: space-between;
    }
  }
}
</style>
