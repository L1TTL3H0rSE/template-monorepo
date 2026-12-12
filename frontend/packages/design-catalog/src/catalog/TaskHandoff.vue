<script setup lang="ts">
import { computed, ref, shallowRef, watch } from "vue";

import {
  handoffSeconds,
  liveHeader,
  liveResource,
  type TaskRecipient,
} from "../liveProtocol";

const props = defineProps<{ task: string; disabled: boolean }>();
const base = new URL(import.meta.env.BASE_URL, location.href);
const opened = ref(false);
const sending = ref(false);
const delivered = ref("");
const error = ref("");
const recipients = shallowRef<TaskRecipient[]>([]);

const listening = computed(
  () => opened.value && !sending.value && !delivered.value,
);

function request(action: string, data: object, signal?: AbortSignal) {
  return fetch(new URL(liveResource + "/" + action, base), {
    method: "POST",
    headers: { "Content-Type": "application/json", [liveHeader]: "1" },
    credentials: "omit",
    mode: "same-origin",
    redirect: "error",
    body: JSON.stringify({ app: __DESIGN_PROJECT__, ...data }),
    signal,
  });
}

function toggle(event: Event) {
  opened.value = (event.currentTarget as HTMLDetailsElement).open;
  error.value = "";
}

async function transfer({ session, label }: TaskRecipient) {
  if (sending.value || props.disabled) {
    return;
  }
  sending.value = true;
  error.value = "";
  try {
    const response = await request("send-task", { session, task: props.task });
    if (response.status === 204) {
      delivered.value = label;
    } else {
      error.value =
        "Подключение недоступно. Попросите агента подключиться заново.";
    }
  } catch {
    error.value =
      "Связь прервалась. Перед повтором проверьте, получил ли агент задачу.";
  } finally {
    sending.value = false;
  }
}

watch(listening, (active, _, onCleanup) => {
  recipients.value = [];
  if (!active) {
    return;
  }
  const controller = new AbortController();
  const { signal } = controller;
  let timer: number | undefined;
  onCleanup(() => {
    controller.abort();
    window.clearTimeout(timer);
  });
  async function refresh() {
    try {
      const response = await request("recipients", {}, signal);
      if (!response.ok) {
        throw new Error();
      }
      const list = await response.json();
      if (!signal.aborted) {
        recipients.value = list;
        timer = window.setTimeout(refresh, 1200);
      }
    } catch {
      if (!signal.aborted) {
        recipients.value = [];
        error.value =
          "Список подключений недоступен. Проверьте локальную витрину и откройте раздел снова.";
      }
    }
  }
  void refresh();
});
</script>

<template>
  <details @toggle="toggle">
    <summary>Передать через MCP</summary>
    <div v-if="delivered" class="frame-actions">
      <span role="status"
        >ID отправлен в «{{ delivered }}». Проверьте ответ в чате. После правок
        обновите diff.</span
      >
      <button type="button" class="open-frame" @click="delivered = ''">
        Выбрать другой чат
      </button>
    </div>
    <template v-else>
      <p>
        Попросите агента вызвать <code>receive_design_task</code> и сверяйте
        метку с чатом. Агент получит цель, пути к файлам и результаты проверок.
        Подключение ждёт {{ handoffSeconds }} секунд.
      </p>
      <div class="frame-actions">
        <span v-if="sending" role="status">Передаём задачу…</span>
        <span v-else-if="!recipients.length && !error" role="status"
          >Ждём подключения к этому проекту…</span
        >
        <button
          v-for="recipient in recipients"
          :key="recipient.session"
          class="open-frame"
          type="button"
          :disabled="disabled || sending"
          @click="transfer(recipient)"
        >
          Передать · {{ recipient.label }}
        </button>
      </div>
    </template>
    <p v-if="error" role="alert">{{ error }}</p>
  </details>
</template>

<style lang="scss" scoped>
button {
  max-inline-size: 100%;
  white-space: normal;
  overflow-wrap: anywhere;
}
</style>
