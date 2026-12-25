<script setup lang="ts">
import {
  computed,
  onMounted,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
} from "vue";

import { boardTaskSource, type BoardItem } from "./board";
import { sendDraft } from "./sendDraft";
import TaskHandoff from "./TaskHandoff.vue";
import { reviewedThreadFrame, taskThread } from "./threadTask";
import type {
  TaskGoal,
  TaskRequest,
  TaskResult,
  taskRevisions,
} from "../authoring/task.mts";
import type { DesignScenario } from "../scenarios";
import { exactSize } from "../viewports";

const props = defineProps<{
  frame: string;
  title: string;
  device: string;
  profile?: string;
  board?: BoardItem;
  fixture?: string;
  variant?: string;
  nuxt: boolean;
  element?: string;
  revision?: string;
  scenarios?: DesignScenario[];
}>();
const emit = defineEmits<{ detach: [] }>();
const project = __DESIGN_PROJECT__;
const base = new URL(import.meta.env.BASE_URL, location.href);
const key = "opendesign:task:" + project + ":" + base.pathname;
const directions = {
  design: "Изменить макет и Vue",
  repair: "Исправить Vue по эталону",
  adopt: "Принять Vue за образец",
};
const pinStatus = {
  matched: "Элемент найден на исходной стороне.",
  missing: "Метка элемента отсутствует в текущей версии.",
  hidden: "Элемент скрыт в текущей версии.",
  ambiguous: "Несколько элементов используют эту метку.",
  unavailable: "Место замечания нужно сверить вручную.",
};
const stageNames = {
  html: "HTML",
  vue: "Vue",
  support: "Фреймы и данные",
  verification: "Сверка",
};
const stages = {
  missing: "нет пары",
  changed: "есть изменения",
  unchanged: "без изменений",
  blocked: "нужно уточнение",
  stale: "устарела",
  "not-run": "не запускалась",
  failed: "есть замечания",
  verified: "подтверждено",
  isolated: "проверен кадр",
};
const task = shallowRef<TaskResult>();
const busy = ref(false);
const error = ref("");
const note = ref("");
const goal = ref("");
const direction = ref<TaskGoal["direction"]>("design");
const scenario = ref("");
const through = ref<number>();
const resume = ref("");
const report = ref("");
const includeThread = ref(false);
const thread = ref<string>();
const sourceLink = ref("");
const linked = shallowRef<ReturnType<typeof taskThread>>();
const selectedRevision = ref("");
const revisions = shallowRef<ReturnType<typeof taskRevisions>>();
const refreshVersions = ref(0);
const controller = new AbortController();
const chooseRevision = computed(
  () =>
    !task.value &&
    !props.board &&
    !linked.value &&
    direction.value !== "design",
);
const flow = computed(() =>
  props.scenarios?.find((s) => s.id === scenario.value),
);
const proof = computed(() => task.value?.check);
const otherFrame = computed(
  () =>
    task.value &&
    (task.value.input.frame !== props.frame ||
      task.value.input.device !== props.device ||
      task.value.input.profile !== props.profile ||
      task.value.input.fixture !== props.fixture ||
      task.value.input.variant !== props.variant),
);

function remember(id: string) {
  try {
    if (id) {
      sessionStorage.setItem(key, id);
    } else {
      sessionStorage.removeItem(key);
    }
  } catch {
    note.value = "Сохраните ID задачи для продолжения.";
  }
}

function start() {
  const { frame, device, profile, fixture, variant, nuxt, element } = props;
  const source = linked.value;
  const board = props.board;
  if (
    board &&
    (exactSize(board) !== device ||
      board.profile !== profile ||
      board.fixture !== fixture ||
      (board.variant && board.variant !== variant))
  ) {
    error.value =
      "Размер, профиль или данные изменились. Выберите карточку на доске заново.";
    return;
  }
  if (
    source &&
    (source.scene.frame !== frame ||
      source.scene.device !== device ||
      source.scene.fixture !== fixture ||
      source.scene.element !== element)
  ) {
    error.value = "Откройте исходную сцену замечания либо снимите привязку.";
    return;
  }
  void submit({
    operation: "start",
    frame,
    device,
    profile,
    fixture,
    variant,
    element,
    revision: chooseRevision.value
      ? selectedRevision.value || undefined
      : props.revision,
    nuxt: nuxt || undefined,
    goal: goal.value,
    direction: direction.value,
    thread:
      source?.scene.thread ?? (includeThread.value ? thread.value : undefined),
    feedback: source?.url,
    board: board && boardTaskSource(board),
    scenario: scenario.value || undefined,
    through: through.value,
  });
}
function clear() {
  remember("");
  task.value = undefined;
  goal.value = "";
  error.value = "";
  report.value = "";
  note.value = "";
  includeThread.value = false;
  linked.value = undefined;
  sourceLink.value = "";
  direction.value = "design";
}

function openThread() {
  error.value = "";
  try {
    linked.value = taskThread(sourceLink.value, project);
    location.hash = linked.value.hash;
  } catch (reason) {
    error.value = String(reason);
  }
}

async function submit(request: TaskRequest) {
  if (busy.value) {
    return;
  }
  busy.value = true;
  error.value = "";
  note.value = "";
  try {
    const result = await sendDraft<TaskResult>(
      { kind: "task", ...request },
      controller.signal,
    );
    task.value = result;
    resume.value = result.task;
    remember(result.task);
    return result;
  } catch (reason) {
    if (!controller.signal.aborted) {
      error.value = reason instanceof Error ? reason.message : String(reason);
    }
  } finally {
    busy.value = false;
  }
}

async function copy() {
  if (!task.value) {
    return;
  }
  try {
    await navigator.clipboard.writeText(
      "Продолжи локальную задачу OpenDesign. Прочитай её через get_design_task или выполни в frontend команду " +
        task.value.command +
        ". После изменений запусти design:task check для этого ID и сообщи, что осталось проверить.",
    );
    note.value = "Команда скопирована.";
  } catch {
    note.value = "Скопируйте команду вручную.";
  }
}

async function copyResult(id: string) {
  const item = await submit({ operation: "status", task: id });
  if (!item || !item.input.feedback) {
    return;
  }
  if (item.stale || item.blocked || !item.check) {
    note.value = "Сначала проверьте актуальную версию задачи.";
    return;
  }
  const reviewed = reviewedThreadFrame(item);
  const status =
    item.check.kind === "review"
      ? "Визуальная сверка · " +
        item.check.status +
        (item.check.verified ? " · подтверждено" : " · требует внимания")
      : "Изолированная проверка · " +
        (item.check.passed ? "пройдена" : "есть замечания") +
        ". Визуальная сверка требуется отдельно.";
  const text = [
    "OpenDesign · задача " + item.task,
    item.input.frame + " · " + item.viewport.width + "×" + item.viewport.height,
    "Версия исходников · " + item.current.source,
    item.check.kind === "audit" && item.check.pin
      ? pinStatus[item.check.pin]
      : undefined,
    "Изменено файлов · " +
      item.changed.length +
      ". В плане состояний · " +
      item.affected.length +
      ".",
    status,
    item.check.kind === "review" ? "Отчёт · " + item.check.report : undefined,
    reviewed
      ? "Проверенный кадр после размещения экспорта · " + reviewed
      : undefined,
  ]
    .filter(Boolean)
    .join("\n");
  try {
    await navigator.clipboard.writeText(text);
    note.value =
      "Итог скопирован. Отправьте его в исходный тред после проверки.";
  } catch {
    note.value = "Копирование недоступно.";
  }
}

watch(
  () => [props.frame, props.fixture, props.variant],
  () => {
    scenario.value = "";
    includeThread.value = false;
    thread.value =
      new URLSearchParams(location.hash.slice(1)).get("thread") ?? undefined;
  },
  { immediate: true, flush: "post" },
);
watch(scenario, () => {
  through.value = undefined;
});
watch(
  [chooseRevision, direction, refreshVersions, () => props.frame],
  async (_, __, onCleanup) => {
    revisions.value = undefined;
    selectedRevision.value = "";
    if (!chooseRevision.value) {
      return;
    }
    const read = new AbortController();
    onCleanup(() => read.abort());
    error.value = "";
    try {
      const result = await sendDraft<ReturnType<typeof taskRevisions>>(
        { kind: "task", operation: "revisions" },
        read.signal,
      );
      if (!read.signal.aborted) {
        revisions.value = result;
        if (
          direction.value === "repair" &&
          props.revision &&
          result.revisions.includes(props.revision)
        ) {
          selectedRevision.value = props.revision;
        }
      }
    } catch (reason) {
      if (!read.signal.aborted) {
        error.value = reason instanceof Error ? reason.message : String(reason);
      }
    }
  },
);
watch(
  () => props.board,
  (card) => {
    if (card) {
      linked.value = undefined;
      includeThread.value = false;
    }
  },
);
onScopeDispose(() => controller.abort());

onMounted(() => {
  try {
    resume.value = sessionStorage.getItem(key) ?? "";
  } catch {
    return;
  }
  if (resume.value) {
    void submit({ operation: "status", task: resume.value });
  }
});
</script>

<template>
  <section
    id="design-task"
    class="catalog-disclosure task"
    aria-label="Задача агенту"
    :aria-busy="busy"
  >
    <template v-if="task">
      <p>
        <strong>{{ task.input.goal }}</strong> ·
        {{ directions[task.input.direction] }}
      </p>
      <p>
        <a :href="task.url">{{ task.selection.title }}</a> ·
        {{ task.viewport.width }} × {{ task.viewport.height }}
        <span v-if="task.profile"> · {{ task.profile.label }}</span>
        <span v-if="task.input.scenario">
          · {{ task.input.scenario }}
          {{ task.input.through ? "до шага " + task.input.through : "" }}</span
        >
        <span v-if="task.input.thread">
          · Замечание {{ task.input.thread }}</span
        >
      </p>
      <p v-if="otherFrame">
        Задача остаётся на исходном кадре. Вернуться можно по ссылке выше.
      </p>
      <p v-if="task.reference">
        {{
          task.reference.side === "vue"
            ? "Принятая реализация Vue"
            : "Эталон HTML"
        }}
        · {{ task.reference.revision.slice(0, 12) }}. Для отчёта design:review
        добавьте <code>{{ task.reference.review }}</code>
      </p>
      <p v-if="task.input.board">
        С доски · {{ task.input.board.side.toUpperCase() }}
        <template v-if="task.input.board.via">
          · {{ task.input.board.via.origin }} ·
          {{ task.input.board.via.scenario }} · шаг
          {{ task.input.board.via.through }}
        </template>
      </p>
      <ol class="task__plan" aria-label="Ход работы">
        <li v-for="step in task.plan" :key="step.stage">
          <strong>{{ stageNames[step.stage] }}</strong> ·
          {{ stages[step.status] }}
        </li>
      </ol>
      <p>
        Выберите подключённый чат или скопируйте команду для агента. Витрина
        читает изменения из рабочей копии.
      </p>
      <TaskHandoff
        v-if="!task.blocked"
        :key="task.task"
        :task="task.task"
        :disabled="busy"
      />
      <code>{{ task.command }}</code>
      <div v-if="task.input.feedback" class="frame-actions">
        <a
          class="open-frame"
          :href="task.input.feedback"
          target="_blank"
          rel="noopener noreferrer"
          >Исходный тред</a
        >
        <button
          type="button"
          class="open-frame"
          :disabled="busy"
          @click="copyResult(task.task)"
        >
          Скопировать итог для треда
        </button>
      </div>
      <div class="frame-actions">
        <button type="button" class="open-frame" @click="copy">
          Скопировать для агента
        </button>
        <a
          v-if="task.editor"
          class="open-frame"
          :href="task.editor"
          target="_blank"
          rel="noopener noreferrer"
          >Открыть в OpenDesign</a
        >
        <button
          type="button"
          class="open-frame"
          :disabled="busy"
          @click="submit({ operation: 'status', task: task.task, diff: true })"
        >
          Обновить и показать diff
        </button>
        <button
          type="button"
          class="open-frame"
          :disabled="busy || !!task.blocked"
          @click="submit({ operation: 'check', task: task.task })"
        >
          Проверить кадр
        </button>
        <button
          type="button"
          class="open-frame"
          :disabled="busy || !!task.blocked"
          @click="
            submit({ operation: 'check', task: task.task, report: 'auto' })
          "
        >
          Приложить последний подходящий отчёт
        </button>
        <button
          type="button"
          class="open-frame"
          :disabled="busy"
          @click="clear"
        >
          Другая задача
        </button>
      </div>
      <p v-if="task.blocked" role="alert">{{ task.blocked }}</p>
      <p v-else-if="task.stale">
        После проверки изменились исходники или решение. Повторите проверку.
      </p>
      <p v-else-if="proof?.kind === 'review'">
        Визуальная сверка · {{ proof.status }} ·
        {{ proof.passed ? "подтверждено" : "требует внимания" }}
      </p>
      <div v-else-if="proof?.kind === 'audit'">
        <p v-if="proof.pin">{{ pinStatus[proof.pin] }}</p>
        <p v-for="check in proof.checks" :key="check.side">
          {{ check.side.toUpperCase() }} ·
          {{ check.passed ? "проверка пройдена" : "ошибка" }}
          <span v-if="check.step"> · шаг {{ check.step }}</span>
          <span v-if="check.checkpoint">
            · контрольный кадр {{ check.checkpoint }}</span
          >
          <span v-if="check.issues.length">
            · axe · {{ check.issues.join(", ") }}</span
          >
        </p>
        <p>Для визуальной сверки приложите отчёт design:review.</p>
      </div>
      <details>
        <summary>
          Затронуто состояний · {{ task.affected.length }} ·
          {{
            task.changed.length
              ? "файлов изменено " + task.changed.length
              : "без изменений"
          }}
        </summary>
        <p>База · {{ task.base.revision ?? task.base.source }}</p>
        <p v-for="path in task.updated.paths" :key="path">{{ path }}</p>
        <p v-if="task.updated.scenarios.length">
          Сценарии · {{ task.updated.scenarios.join(", ") }}
        </p>
        <p v-if="task.added.length">
          Новые кадры в плане · {{ task.added.join(", ") }}
        </p>
        <p v-if="task.changed.length">
          Изменения · {{ task.changed.join(", ") }}
        </p>
        <p v-if="task.expanded">
          Есть нераспознанные зависимости. В план включён весь каталог.
        </p>
        <p>{{ task.affected.join(", ") }}</p>
      </details>
      <pre v-for="patch in task.patches" :key="patch.path"
        >{{ patch.diff }}{{ patch.truncated ? "…" : "" }}</pre>
      <details>
        <summary>Приложить отчёт по ID</summary>
        <form
          @submit.prevent="
            submit({ operation: 'check', task: task.task, report })
          "
        >
          <label
            >ID отчёта design:review<input
              v-model.trim="report"
              required
              pattern="[a-f0-9]{64}"
          /></label>
          <button class="open-frame" type="submit" :disabled="busy">
            Сверить с отчётом
          </button>
        </form>
      </details>
    </template>
    <template v-else>
      <p v-if="board">
        Карточка доски · {{ board.id }} · {{ board.side.toUpperCase() }} ·
        {{ board.width }} × {{ board.height }}
        <template v-if="board.scenario">
          · {{ board.scenario }} · шаг {{ board.through }}</template
        >
        <button type="button" class="open-frame" @click="emit('detach')">
          Убрать привязку к доске
        </button>
      </p>
      <details v-else>
        <summary>Из замечания</summary>
        <form @submit.prevent="openThread">
          <label
            >Ссылка «Скопировать для задачи» из треда<input
              v-model.trim="sourceLink"
              required
              type="url"
              maxlength="3072"
          /></label>
          <div class="frame-actions">
            <button type="submit" class="open-frame">
              Открыть исходную сцену
            </button>
            <button
              type="button"
              class="open-frame"
              :disabled="!sourceLink || busy"
              @click="submit({ operation: 'find', feedback: sourceLink })"
            >
              Найти локальную задачу
            </button>
          </div>
        </form>
      </details>
      <p v-if="linked">
        Замечание {{ linked.scene.thread }} · {{ linked.side.toUpperCase() }} ·
        ревизия {{ linked.revision.slice(0, 10) }}
        <button class="open-frame" type="button" @click="linked = undefined">
          Снять привязку
        </button>
      </p>
      <form @submit.prevent="start">
        <label
          >Что изменить · {{ title
          }}<textarea
            v-model.trim="goal"
            rows="2"
            required
            maxlength="1200"
            placeholder="Например, перенеси действия карточки в меню"
          ></textarea>
        </label>
        <div class="detail__controls">
          <label
            >Задача<select v-model="direction">
              <option v-for="(label, id) in directions" :key="id" :value="id">
                {{ label }}
              </option>
            </select></label
          >
          <label v-if="chooseRevision">
            {{
              direction === "adopt"
                ? "Версия с принятым Vue"
                : "Версия с эталоном HTML"
            }}
            <select
              v-model="selectedRevision"
              :required="direction === 'adopt'"
            >
              <option value="">
                {{
                  direction === "adopt"
                    ? "Выберите ревизию"
                    : "Принятый макет, иначе текущий"
                }}
              </option>
              <option
                v-for="id in revisions?.revisions"
                :key="id"
                :value="id"
                :title="id"
              >
                {{ id === revisions?.latest ? "Последняя" : "Архив" }} ·
                {{ id.slice(0, 12) }}
              </option>
            </select>
          </label>
          <button
            v-if="chooseRevision"
            type="button"
            class="open-frame"
            @click="refreshVersions++"
          >
            Обновить список версий
          </button>
          <label v-if="scenarios?.length"
            >Сценарий<select v-model="scenario">
              <option value="">Только кадр</option>
              <option
                v-for="entry in scenarios"
                :key="entry.id"
                :value="entry.id"
              >
                {{ entry.title }}
              </option>
            </select></label
          >
          <label v-if="flow"
            >До шага<select v-model="through">
              <option :value="undefined">До конца</option>
              <option
                v-for="index in flow.steps.length"
                :key="index"
                :value="index"
              >
                {{ index }}
              </option>
            </select></label
          >
        </div>
        <p v-if="direction === 'adopt'">
          Перенесите в HTML уже выбранный вариант Vue. Саму реализацию оставьте
          без изменений.
          <template v-if="board">
            Используется версия, совпадающая с рабочей копией.</template
          >
        </p>
        <p v-if="chooseRevision && revisions && !revisions.revisions.length">
          Сначала сохраните версию командой
          <code>pnpm design:export --app {{ project }}</code> и обновите список.
        </p>
        <label v-if="thread && !linked"
          ><input v-model="includeThread" type="checkbox" /> Привязать ID
          замечания {{ thread }} без текста обсуждения</label
        >
        <p>
          Задача сохранится локально. Вы сами выбираете, какому агенту передать
          её ID.
        </p>
        <button class="open-frame" type="submit" :disabled="busy || !goal">
          Подготовить задачу
        </button>
      </form>
      <details>
        <summary>Продолжить по ID</summary>
        <form @submit.prevent="submit({ operation: 'status', task: resume })">
          <label
            >ID задачи<input
              v-model.trim="resume"
              required
              pattern="[a-f0-9]{64}"
          /></label>
          <button type="submit" class="open-frame" :disabled="busy">
            Продолжить
          </button>
        </form>
      </details>
    </template>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="busy || note" role="status">
      {{ busy ? "Загружаем данные задачи…" : note }}
    </p>
  </section>
</template>

<style lang="scss" scoped>
.task {
  display: grid;
  gap: var(--space-control);
  margin-block-end: var(--space-toolbar);
  overflow-wrap: anywhere;
  font-size: var(--caption-size);

  &__plan {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-control);
    list-style: none;
    margin: 0;
    padding: 0;
    li {
      padding: var(--space-tight) var(--space-control);
      border-radius: var(--panel-radius);
      background: var(--canvas);
    }
  }
  p {
    margin: 0;
  }
  form {
    display: grid;
    gap: var(--space-control);
    justify-items: start;
  }
  // Ширина подписи зависит от системного шрифта, поэтому кнопка может переноситься.
  :deep(.open-frame) {
    max-inline-size: 100%;
    white-space: normal;
  }
  label {
    max-inline-size: 100%;
  }
  label:has(textarea, input:not([type="checkbox"])) {
    inline-size: 100%;
  }
  pre {
    min-inline-size: 0;
    max-block-size: 28rem;
  }
  input:not([type="checkbox"]),
  textarea {
    display: block;
    inline-size: 100%;
    padding: var(--space-control);
    font: inherit;
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--panel-radius);
    resize: vertical;
  }
  .detail__controls {
    margin: 0;
    max-inline-size: 100%;
  }
  :disabled {
    opacity: 0.6;
    cursor: default;
  }
}
</style>
