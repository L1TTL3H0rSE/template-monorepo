<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  onMounted,
  ref,
  useTemplateRef,
} from "vue";

import {
  createFeedbackClient,
  feedbackFrame,
  type FeedbackThread,
} from "../feedback";
import { acceptedFor, type AcceptedState } from "./acceptedStates";
import { coverage } from "./coverage";
import { feedbackLink, statusNames } from "./feedbackLink";
import {
  matchesReview,
  reviewResults,
  type ReviewResult,
} from "./reviewResults";
import type { CatalogState } from "./states";
import type { Viewport } from "../viewports";

const props = defineProps<{
  states: CatalogState[];
  viewport: Viewport & { profile?: { id: string } };
  revision?: string;
  publishedRoot?: URL;
  feedbackBase?: string;
  checks: Record<string, string>;
  fixture?: string;
  current: string;
  accepted?: AcceptedState[];
}>();
const emit = defineEmits<{ select: [state: CatalogState] }>();

const dialog = useTemplateRef("dialog");
const Decisions = __DESIGN_DEV__
  ? defineAsyncComponent(() => import("./CatalogDecisions.vue"))
  : undefined;

const active = ref(false);
const filter = ref("");
const text = ref("");
const app = __DESIGN_PROJECT__;
const report = new URLSearchParams(location.hash.slice(1)).get("report");
const review = ref<ReviewResult[]>([]);
const reviewUrl = ref("");
const warning = ref("");
const contracts = ref(new Map<string, string[]>());
const errors = ref<string[]>([]);
const threads = ref<FeedbackThread[]>([]);
const feedbackWarning = ref("");

const currentUrl = () => location.href;
const dev = __DESIGN_DEV__;

const rows = computed(() =>
  props.states.flatMap((state) => {
    const row = coverage(state);
    const diagnostics = contracts.value.get(state.item.primitive ?? "");
    const fixture = row.id === props.current ? props.fixture : row.fixture;
    const check =
      props.checks[JSON.stringify([row.id, props.viewport, fixture])];
    const results = review.value.filter(
      (result) =>
        matchesReview(result, row.id, props.viewport, fixture) ||
        (!result.selection.fixture &&
          fixture === row.fixture &&
          matchesReview(result, row.id, props.viewport)),
    );
    const discussions = threads.value.filter(
      ({ context }) =>
        context.showcaseRevision === props.revision &&
        feedbackFrame(context) === row.id &&
        context.viewport.width === props.viewport.width &&
        context.viewport.height === props.viewport.height &&
        (context.fixture ?? row.fixture) === fixture,
    );
    // Без журнала статус неизвестен. Старые публикации его не содержат.
    const base =
      props.accepted && row.html && row.purpose !== "documentation"
        ? (acceptedFor(props.accepted, row.id, props.viewport, {
            fixture,
            initial: row.fixture,
          }) ?? null)
        : undefined;
    const recorded = results.filter(
      (r) => !r.stale && r.status !== "Инвентаризация",
    );
    if (!state.terms.includes(text.value.toLowerCase().trim())) {
      return [];
    }
    if (
      (filter.value === "awaiting" && base !== null) ||
      (filter.value === "threads" &&
        !discussions.some((thread) => thread.status !== "resolved")) ||
      (filter.value === "outdated" && !results.some((r) => r.stale)) ||
      (filter.value === "exceptions" &&
        !recorded.some((r) => r.status === "Исключение")) ||
      (filter.value === "unnamed" && !state.item.automatic) ||
      (filter.value === "stale" && !diagnostics?.length) ||
      (filter.value === "axe" &&
        !errors.value.includes(row.id) &&
        !recorded.some((r) => r.accessibility)) ||
      (filter.value === "design" && row.html) ||
      (filter.value === "vue" && row.vue) ||
      (filter.value === "publication" && row.published) ||
      (filter.value === "checks" && (check || recorded.length)) ||
      (filter.value === "errors" &&
        check !== "Ошибка" &&
        !recorded.some(
          (r) =>
            r.verdict?.strictFailure ||
            ["Ошибка", "Исправить"].includes(r.status),
        ))
    ) {
      return [];
    }
    return [
      { state, row, fixture, check, results, discussions, diagnostics, base },
    ];
  }),
);

function select(state: CatalogState) {
  dialog.value?.close();
  emit("select", state);
}

async function open() {
  active.value = true;
  dialog.value?.showModal();
  if (props.feedbackBase && props.revision) {
    feedbackWarning.value = "";
    try {
      threads.value = await createFeedbackClient(props.feedbackBase).list(
        props.revision,
      );
    } catch {
      threads.value = [];
      feedbackWarning.value =
        "Сервис комментариев недоступен. Результаты ревью можно посмотреть в отчёте.";
    }
  }
  if (!dev) {
    return;
  }
  try {
    const [system, server] = await Promise.all(
      ["__design__/design-system/catalog.json", "__design_project.json"].map(
        async (path) => {
          const result = await fetch(new URL(path, document.baseURI), {
            cache: "no-store",
          });
          if (!result.ok) {
            throw new Error();
          }
          return result.json();
        },
      ),
    );
    contracts.value = new Map(
      system.components.map(
        (entry: { name: string; diagnostics?: string[] }) => [
          entry.name,
          entry.diagnostics ?? [],
        ],
      ),
    );
    errors.value = server.a11yErrors ?? [];
  } catch {
    warning.value = "Не удалось обновить статусы локальной витрины";
  }
}

onMounted(async () => {
  if (!props.publishedRoot || !report || !/^[a-f0-9]{64}$/u.test(report)) {
    return;
  }
  try {
    const url = new URL("reviews/" + report, props.publishedRoot);
    const response = await fetch(url.href + ".json", { redirect: "error" });
    if (!response.ok) {
      throw new Error();
    }
    review.value = reviewResults(await response.json(), app, props.revision);
    reviewUrl.value = url.href + ".html";
  } catch {
    warning.value = "Отчёт недоступен. Откройте его рядом с архивом витрины.";
  }
});
</script>
<template>
  <button type="button" class="coverage-trigger" @click="open">Покрытие</button>
  <dialog
    ref="dialog"
    class="coverage"
    aria-labelledby="coverage-title"
    @close="active = false"
  >
    <template v-if="active">
      <div class="coverage__bar">
        <h2 id="coverage-title">Покрытие · {{ app }}</h2>
        <button type="button" @click="dialog?.close()">Закрыть</button>
      </div>
      <p>
        {{ revision?.slice(0, 10) ?? "Рабочая версия" }} ·
        {{ viewport.width }} × {{ viewport.height }} · {{ rows.length }} из
        {{ states.length }}
      </p>
      <div class="coverage__bar">
        <input
          v-model="text"
          aria-label="Поиск по покрытию"
          placeholder="Экран или состояние"
        />
        <select v-model="filter" aria-label="Пробелы в покрытии">
          <option value="">Все состояния</option>
          <option value="design">Без HTML</option>
          <option value="vue">Без Vue</option>
          <option value="publication">Черновики</option>
          <option v-if="accepted" value="awaiting">Ожидают принятия</option>
          <option v-if="dev" value="unnamed">Без именованных состояний</option>
          <option v-if="dev" value="stale">Устаревший контракт</option>
          <option value="axe">Ошибки доступности</option>
          <option value="checks">Без проверки</option>
          <option value="errors">С ошибками</option>
          <option v-if="reviewUrl" value="outdated">Другая ревизия</option>
          <option v-if="reviewUrl" value="exceptions">Исключения</option>
          <option v-if="feedbackBase && revision" value="threads">
            Открытые обсуждения
          </option>
        </select>
      </div>
      <p v-if="feedbackWarning" role="status">{{ feedbackWarning }}</p>
      <p v-if="warning" role="status">{{ warning }}</p>
      <Decisions v-if="Decisions" :current="current" :initial="report" />
      <div class="coverage__list">
        <table>
          <thead>
            <tr>
              <th>Состояние</th>
              <th>Макет</th>
              <th>Vue</th>
              <th>Сценарии</th>
              <th>Проверка и ревью</th>
              <th>Публикация</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="{
                state,
                row,
                fixture: data,
                check,
                results,
                discussions,
                diagnostics,
                base,
              } in rows"
              :key="row.id"
            >
              <td>
                <button type="button" @click="select(state)">
                  {{ state.context }} · {{ state.title }}</button
                ><small v-if="data">{{ data }}</small>
                <small v-for="reason in diagnostics" :key="reason">{{
                  reason
                }}</small>
              </td>
              <td>
                {{ row.design }} {{ row.version
                }}<small v-if="row.snapshots"
                  >Снимков · {{ row.snapshots }}</small
                >
                <small v-if="base" :title="base.revision"
                  >Принят {{ base.date }} ·
                  {{ base.revision.slice(0, 10) }}</small
                >
                <small v-else-if="base === null">Ожидает принятия</small>
              </td>
              <td>{{ row.vue ? "Есть" : "Нет" }}</td>
              <td>{{ row.scenarios.join(", ") || "—" }}</td>
              <td>
                {{ check ?? (results.length ? "" : "—") }}
                <a
                  v-for="result in results"
                  :key="result.key"
                  :href="reviewUrl + '#' + result.key"
                >
                  {{ result.stale ? "Другая ревизия · " : ""
                  }}{{ result.status }} {{ result.selection.scenario }}
                  {{ result.selection.variant }}
                  {{ result.decision?.owner }}
                </a>
                <a
                  v-for="thread in discussions"
                  :key="thread.id"
                  :href="feedbackLink(currentUrl(), thread)"
                  @click="dialog?.close()"
                >
                  Обсуждение · {{ statusNames[thread.status] }}
                </a>
              </td>
              <td>{{ row.published ? "Включено" : "Черновик" }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </dialog>
</template>
<style lang="scss">
.coverage-trigger,
.coverage button {
  background: transparent;
  border: 0;
  color: var(--accent);
  cursor: pointer;
  text-align: left;
  font: inherit;
}
.coverage {
  width: min(94vw, 76rem);
  padding: 1.5rem;
  color: var(--ink);
  border: 1px solid var(--line);
  border-radius: 1rem;
  &::backdrop {
    background: rgb(24 19 45 / 38%);
  }
  &__bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 1rem;
  }
  &__list {
    max-height: 58vh;
    overflow: auto;
    margin-top: 1rem;
  }
  h2 {
    margin: 0;
  }
  a,
  small {
    display: block;
    overflow-wrap: anywhere;
  }
  table {
    width: 100%;
    border-spacing: 0;
    font-size: 0.875rem;
  }
  th,
  td {
    padding: 0.75rem;
    text-align: left;
    border-bottom: 1px solid var(--line);
  }
  th {
    position: sticky;
    top: 0;
    background: var(--surface, white);
  }
  input,
  select {
    padding: 0.5rem;
    max-width: 100%;
    font: inherit;
    border: 1px solid var(--line);
    border-radius: 0.5rem;
  }
}
</style>
