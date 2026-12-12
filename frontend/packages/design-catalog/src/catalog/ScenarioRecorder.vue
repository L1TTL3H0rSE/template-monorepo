<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from "vue";

import {
  checkScenarios,
  scenarioKind,
  type ScenarioStep,
  type StepTarget,
} from "../scenarios";

const props = defineProps<{
  host: HTMLElement | null;
  frame: string;
  fixture?: string;
}>();

const steps = ref<ScenarioStep[]>([]);
const active = ref(false);
const recordFixtureValues = ref(false);
const observations = ref<string[]>([]);
const message = ref("");
const draft = ref("");

const snapshot = computed(() =>
  JSON.stringify(
    {
      frame: props.frame,
      fixture: props.fixture,
      id: "draft",
      kind: "recording",
      title: "Черновик",
      steps: steps.value,
    },
    null,
    2,
  ),
);
let cleanup: (() => void) | undefined;
function stop() {
  cleanup?.();
  cleanup = undefined;
  active.value = false;
}
function targetOf(node: HTMLElement): StepTarget | undefined {
  const marker = node.dataset.designElement;
  if (marker && /^[\w-]+$/u.test(marker)) {
    return { element: marker };
  }
  const role =
    node.getAttribute("role") === "tab"
      ? "tab"
      : (
          {
            BUTTON: "button",
            A: "link",
            TEXTAREA: "textbox",
            SELECT: "combobox",
            INPUT:
              node.getAttribute("type") === "checkbox" ? "checkbox" : "textbox",
          } as const
        )[node.tagName as "BUTTON" | "A" | "INPUT" | "SELECT" | "TEXTAREA"];
  const name =
    node.getAttribute("aria-label") ||
    node
      .getAttribute("aria-labelledby")
      ?.split(" ")
      .map((id) => node.ownerDocument.getElementById(id)?.textContent)
      .join(" ") ||
    ("labels" in node
      ? (node as HTMLInputElement).labels?.[0]?.textContent
      : node.textContent);
  if (name?.trim() && role) {
    return { role, name: name.trim() };
  }
}
function record(event: Event) {
  const node = (event.target as Element | null)?.closest<HTMLElement>(
    'input,textarea,button,select,a,[role="tab"],[data-design-element]',
  );
  if (
    !node ||
    node.matches(
      'input[type="password"],input[type="file"],input[type="hidden"],[autocomplete*="password"],[autocomplete="one-time-code"]',
    )
  ) {
    return;
  }
  const target = targetOf(node);
  if (!target) {
    message.value = "Элемент пропущен. Укажите доступное имя или метку.";
    return;
  }
  let step: ScenarioStep;
  if (event.type === "keydown") {
    const e = event as KeyboardEvent;
    if (
      ![
        "Escape",
        "Enter",
        "Tab",
        "ArrowUp",
        "ArrowDown",
        "ArrowLeft",
        "ArrowRight",
      ].includes(e.key) ||
      (e.key === "Enter" && node.matches("button,a"))
    ) {
      return;
    }
    step = {
      ...target,
      action: "press",
      value: e.key === "Tab" && e.shiftKey ? "Shift+Tab" : e.key,
    };
  } else if (event.type === "click") {
    if (node.matches('input:not([type="checkbox"]),textarea,select')) {
      return;
    }
    step = { ...target, action: "click" };
  } else {
    if (
      !node.matches("input,textarea,select") ||
      node.matches('input[type="checkbox"]')
    ) {
      return;
    }
    if (
      !recordFixtureValues.value ||
      node.matches(
        'input[type="email"],input[type="tel"],[autocomplete*="email"],[autocomplete*="tel"],[autocomplete*="cc-"]',
      )
    ) {
      message.value = "Значение поля пропущено.";
      return;
    }
    step = {
      ...target,
      action: node.matches("select") ? "select" : "fill",
      value: (node as HTMLInputElement).value,
    };
    const last = steps.value.at(-1);
    if (
      last &&
      last.action === step.action &&
      JSON.stringify({ ...last, value: "" }) ===
        JSON.stringify({ ...step, value: "" })
    ) {
      steps.value.pop();
    }
  }
  steps.value.push(step);
  draft.value = snapshot.value;
  if (steps.value.length >= 100) {
    stop();
    message.value = "Записано 100 шагов.";
  }
}
function start() {
  const frame = props.host?.querySelector<HTMLIFrameElement>(
    'iframe[data-feedback-side="vue"]',
  );
  const doc = frame?.contentDocument;
  if (!doc || !frame || !doc.querySelector("#frame")) {
    message.value = "Откройте загруженный Vue-фрейм.";
    return;
  }
  message.value = "";
  steps.value = [];
  draft.value = "";
  observations.value = [];
  const note = (text: string) => {
    observations.value = [
      ...observations.value.slice(-99),
      steps.value.length + " · " + text,
    ];
  };
  const observe = (event: Event) => {
    const node = event.target as Element | null;
    if (node?.matches?.("input,textarea,select") && event.type === "change") {
      note("Изменено значение поля");
    } else if (node?.closest?.("a[href]")) {
      note("Переход по ссылке");
    } else if (event.type === "submit") {
      note("Отправка формы");
    }
  };
  const dialogs = () =>
    doc.querySelectorAll(
      'dialog[open],[role="dialog"]:not([hidden],[aria-hidden="true"])',
    ).length;
  let count = dialogs();
  const observer = new MutationObserver(() => {
    const next = dialogs();
    if (count !== next) {
      note(next > count ? "Открыт диалог" : "Диалог закрыт");
    }
    count = next;
  });
  observer.observe(doc.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["open", "hidden", "aria-hidden"],
  });
  const observed = ["change", "submit", "click"];
  for (const name of observed) {
    doc.addEventListener(name, observe);
  }
  const events = ["click", "input", "keydown"];
  for (const name of events) {
    doc.addEventListener(name, record, true);
  }
  frame.addEventListener("load", stop);
  cleanup = () => {
    for (const name of events) {
      doc.removeEventListener(name, record, true);
    }
    frame.removeEventListener("load", stop);
    observer.disconnect();
    for (const name of observed) {
      doc.removeEventListener(name, observe);
    }
  };
  active.value = true;
}

async function copy() {
  try {
    const scenario = JSON.parse(draft.value);
    if (scenario.frame !== props.frame || scenario.fixture !== props.fixture) {
      throw new Error("Состояние изменилось");
    }
    checkScenarios([scenario]);
    if (
      scenario.kind === "recording" &&
      scenarioKind({ ...scenario, kind: undefined }) === "assertion"
    ) {
      delete scenario.kind;
      draft.value = JSON.stringify(scenario, null, 2);
    }
    await navigator.clipboard.writeText(draft.value);
    message.value =
      scenarioKind(scenario) === "assertion"
        ? "Сценарий с проверкой скопирован."
        : "Черновик скопирован.";
  } catch {
    message.value = "Проверьте JSON и доступ к буферу обмена.";
  }
}

watch([() => props.frame, () => props.fixture], () => {
  stop();
  recordFixtureValues.value = false;
  observations.value = [];
  steps.value = [];
  draft.value = "";
  message.value = "";
});
onScopeDispose(stop);
</script>
<template>
  <details
    class="catalog-disclosure"
    @toggle="!($event.target as HTMLDetailsElement).open && stop()"
  >
    <summary>Запись сценария</summary>
    <p>
      Используйте вымышленные данные. Проверьте записанные значения и добавьте
      ожидаемые результаты перед сохранением.
    </p>
    <label>
      <input v-model="recordFixtureValues" type="checkbox" :disabled="active" />
      Записывать вымышленные значения полей
    </label>
    <button type="button" @click="active ? stop() : start()">
      {{ active ? "Остановить запись" : "Начать запись" }}
    </button>
    <span role="status">{{
      message || (active ? "Запись · " + steps.length + " действий" : "")
    }}</span>
    <details v-if="observations.length">
      <summary>Наблюдения по шагам · не входят в сценарий</summary>
      <ul>
        <li v-for="(note, i) in observations" :key="i">{{ note }}</li>
      </ul>
    </details>
    <template v-if="draft">
      <textarea
        v-model="draft"
        class="scenario-json"
        aria-label="Шаги сценария"
        rows="9"
        :readonly="active"
      />
      <button v-if="!active" type="button" @click="copy">
        Скопировать JSON
      </button>
    </template>
  </details>
</template>
<style lang="scss">
.scenario-json {
  display: block;
  width: 100%;
  resize: vertical;
  color: var(--ink);
  background: var(--surface);
  border: 1px solid var(--line);
  padding: var(--space-control);
}
</style>
