<script setup lang="ts">
import { computed, ref, shallowRef, watch } from "vue";

import { sendDraft } from "./sendDraft";
import type { LocalReview } from "../authoring/review.mts";

const props = defineProps<{ current: string; initial: string | null }>();

const active = ref(false);
const reports = ref<{ id: string; date: number }[]>([]);
const report = ref("");
const summary = shallowRef<LocalReview>();
const frame = ref("");
const group = ref("");
const allSizes = ref(false);
const owner = ref("");
const reason = ref("");
const decision = ref("accept");
const error = ref("");
const notice = ref("");
const busy = ref(false);
const preview = shallowRef<{
  expected: string;
  diff: string;
  scope: unknown[];
}>();
const images = shallowRef<{ side: string; src: string }[]>([]);

const row = computed(() =>
  summary.value?.rows.find((r) => r.key === frame.value),
);
const selected = computed(() =>
  summary.value?.groups.find((g) => g.id === group.value),
);
const rows = computed(
  () =>
    summary.value?.rows.filter(
      (r) => !selected.value || selected.value.keys.includes(r.key),
    ) ?? [],
);
const base = computed(() => row.value?.accepted);
// Макет принимают отдельно от решения о совпадении. Одно не заменяет другое.
const acceptance = computed(() => ["pin", "restore"].includes(decision.value));
const input = computed(() => {
  const shared = { owner: owner.value, reason: reason.value };
  const device = allSizes.value ? undefined : row.value?.device;
  if (decision.value === "restore") {
    return {
      operation: "restore",
      ...shared,
      ...row.value?.check,
      device,
      full: undefined,
    };
  }
  return {
    ...(acceptance.value
      ? { operation: "accept" }
      : { decision: decision.value }),
    ...shared,
    report: report.value,
    ...(group.value
      ? { group: group.value }
      : { frame: row.value?.frame, device }),
  };
});
const changeNames: Record<string, string> = {
  unchanged: "без изменений",
  changed: "изменён",
  unavailable: "нет данных",
  "not-requested": "без базы",
  match: "совпадает",
  different: "есть отличия",
};

function reload() {
  return run(async () => {
    reports.value = (
      await request<{ reports: typeof reports.value }>({ operation: "list" })
    ).reports;
    await read(
      reports.value.find((r) => r.id === (report.value || props.initial))?.id ??
        reports.value[0]?.id ??
        "",
    );
  });
}
function showImages() {
  return run(async () => {
    images.value = (
      await request<{ images: typeof images.value }>({
        operation: "images",
        report: report.value,
        key: frame.value,
      })
    ).images;
  });
}
function submit() {
  return run(async () => {
    const expected = preview.value?.expected;
    const result = await request<NonNullable<typeof preview.value>>({
      operation: acceptance.value ? "acceptance" : "decision",
      input: input.value,
      expected,
    });
    if (!expected) {
      preview.value = result;
      return;
    }
    const accepted = acceptance.value;
    preview.value = undefined;
    const previous = frame.value;
    await read(report.value);
    frame.value = previous;
    notice.value = accepted
      ? "Принятый макет обновлён. Проверок: " +
        result.scope.length +
        ". Добавьте журнал и архив ревизии в коммит."
      : "Решение сохранено. Проверок: " +
        result.scope.length +
        ". Следующий прогон учтёт его при совпадении входных данных.";
  });
}

function request<Result>(payload: object) {
  return sendDraft<Result>({ kind: "review", ...payload });
}

async function run(operation: () => Promise<void>) {
  busy.value = true;
  error.value = "";
  notice.value = "";
  try {
    await operation();
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
    preview.value = undefined;
  } finally {
    busy.value = false;
  }
}

async function read(id: string) {
  summary.value = undefined;
  group.value = "";
  frame.value = "";
  report.value = id;
  images.value = [];
  if (!id) {
    return;
  }
  const data: LocalReview = await request({ operation: "open", report: id });
  summary.value = data;
  frame.value =
    data.rows.find((r) => r.frame === props.current)?.key ??
    data.rows[0]?.key ??
    "";
}

watch(input, () => {
  preview.value = undefined;
  notice.value = "";
  error.value = "";
});
watch(group, () => {
  if (!rows.value.some((r) => r.key === frame.value)) {
    frame.value = rows.value[0]?.key ?? "";
  }
});
watch([frame, group], () => {
  images.value = [];
  if (acceptance.value) {
    decision.value = "accept";
  }
});
</script>

<template>
  <details
    class="decisions"
    @toggle="
      active = ($event.target as HTMLDetailsElement).open;
      if (active) reload();
    "
  >
    <summary>Отчёты и решения</summary>
    <div v-if="active">
      <p v-if="!busy && !reports.length && !error">
        Создайте первый отчёт командой <code>pnpm design:review</code> после
        экспорта витрины.
      </p>
      <fieldset v-if="reports.length" :disabled="busy">
        <legend>Локальный отчёт</legend>
        <label
          >Проверка
          <select
            :value="report"
            @change="
              run(() => read(($event.target as HTMLSelectElement).value))
            "
          >
            <option v-for="r of reports" :key="r.id" :value="r.id">
              {{ new Date(r.date).toLocaleString("ru-RU") }} ·
              {{ r.id.slice(0, 10) }}
            </option>
          </select>
        </label>
        <template v-if="summary">
          <p>
            {{ summary.revision.slice(0, 12) }} · {{ summary.intent }} ·
            Проверок: {{ summary.rows.length }}
          </p>
          <p v-if="summary.stale" role="status">
            Исходники изменились. Для решения обновите экспорт и отчёт.
          </p>
          <p v-if="summary.issues.length">
            Проблемы с эталоном — {{ summary.issues.join(", ") }}
          </p>
          <label v-if="summary.groups.length"
            >Общие признаки
            <select v-model="group">
              <option value="">Разобрать один кадр</option>
              <option
                v-for="item of summary.groups"
                :key="item.id"
                :value="item.id"
              >
                {{ item.title }} · {{ item.keys.length }}
              </option>
            </select>
          </label>
          <label
            >Кадр
            <select v-model="frame">
              <option v-for="item of rows" :key="item.key" :value="item.key">
                {{ item.title }} · {{ item.device }} · {{ item.status }}
              </option>
            </select>
          </label>
        </template>
        <template v-if="row && summary">
          <p>
            {{ row.frame }} · {{ row.status }} · HTML
            {{ changeNames[row.design] }} · Vue
            {{ changeNames[row.implementation] }} · Сравнение —
            {{ changeNames[row.visual] }}
          </p>
          <p v-if="row.scenario">Сценарий {{ row.scenario }}</p>
          <p v-if="base">
            Принятый макет {{ base.revision.slice(0, 10) }} · {{ base.date }} ·
            {{ base.owner }}
          </p>
          <p v-else-if="base === null">Макет ожидает принятия</p>
          <p v-if="row.failures.length">{{ row.failures.join(", ") }}</p>
          <ul v-if="row.changes.length">
            <li v-for="(change, index) of row.changes" :key="index">
              {{ change.on }} · {{ change.property }} · {{ change.before }} →
              {{ change.after }}
            </li>
          </ul>
          <button type="button" @click="showImages">Показать снимки</button>
          <div v-if="images.length" class="decisions__images">
            <figure v-for="img of images" :key="img.side">
              <figcaption>{{ img.side }}</figcaption>
              <img :alt="img.side" :src="img.src" />
            </figure>
          </div>
          <p v-if="row.decision">
            {{ row.decision.owner }} · {{ row.decision.result }} ·
            {{ row.decision.reason }}
          </p>
          <form v-if="!summary.stale" @submit.prevent="submit">
            <label
              >Решение
              <select v-model="decision">
                <option value="accept">Принять совпадение</option>
                <option value="repair">Вернуть на доработку</option>
                <option value="exception">Зафиксировать исключение</option>
                <option v-if="base !== undefined || group" value="pin">
                  Принять версию макета
                </option>
                <option v-if="base?.previous && !group" value="restore">
                  Вернуть прежний макет
                </option>
              </select>
            </label>
            <label v-if="!group"
              ><input v-model="allSizes" type="checkbox" /> Все размеры этого
              кадра в отчёте</label
            >
            <label
              >Автор <input v-model.trim="owner" required maxlength="120"
            /></label>
            <label
              >Обоснование
              <input v-model.trim="reason" required maxlength="1500"
            /></label>
            <p v-if="decision === 'pin'">
              Проверки будут сравнивать Vue с макетом ревизии
              {{ summary.revision.slice(0, 10) }}, пока вы не примете другую.
            </p>
            <p v-else-if="decision === 'restore'">
              Действующей снова станет ревизия
              {{ base?.previous?.slice(0, 10) }}.
            </p>
            <p>Автор и обоснование будут видны в следующих отчётах.</p>
            <div v-if="preview">
              <strong>Затронуто проверок: {{ preview.scope.length }}</strong>
              <pre>{{ preview.diff || "Без изменений" }}</pre>
            </div>
            <button type="submit">
              {{ preview ? "Записать решение" : "Проверить изменения" }}
            </button>
          </form>
        </template>
      </fieldset>
      <p v-if="busy" role="status">Проверяем отчёт…</p>
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-if="notice" role="status">{{ notice }}</p>
    </div>
  </details>
</template>

<style scoped lang="scss">
.decisions {
  margin-block: 1rem;
  font-size: 0.9rem;
  overflow-wrap: anywhere;
  summary {
    cursor: pointer;
    color: var(--accent);
    font-weight: 600;
  }
  fieldset,
  form {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    align-items: end;
    border: 0;
    margin: 0;
    padding: 1rem 0 0;
    min-width: 0;
  }
  fieldset {
    margin-top: 1rem;
  }
  legend {
    font-weight: 650;
  }
  label {
    max-width: 100%;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--space-tight);
  }
  input,
  select {
    min-width: 0;
    max-width: 100%;
    font: inherit;
    padding: 0.45rem;
    border: 1px solid var(--line);
    border-radius: 0.5rem;
  }
  p,
  form,
  form > div {
    width: 100%;
  }
  button {
    padding: 0.5rem 0.85rem;
    border: 1px solid var(--line);
    border-radius: 0.5rem;
    background: var(--surface);
    color: var(--accent);
    font: inherit;
    cursor: pointer;
  }
  button:hover {
    background: var(--accent-soft);
  }
  button[type="submit"] {
    background: var(--accent);
    color: var(--surface);
  }
  pre {
    max-height: 14rem;
    overflow: auto;
  }
  &__images {
    width: 100%;
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(23rem, 100%), 1fr));
    gap: 0.75rem;
  }
  figure {
    margin: 0;
  }
  img {
    max-width: 100%;
    max-height: 26rem;
  }
  [role="alert"] {
    font-weight: 600;
  }
}
</style>
