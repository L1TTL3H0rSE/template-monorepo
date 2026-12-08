<script setup lang="ts">
import { useEventListener } from "@vueuse/core";
import {
  computed,
  onMounted,
  onScopeDispose,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from "vue";

import {
  fixtureMessage,
  sendFixture,
  type FixtureSelection,
} from "../appFixtureProtocol";
import CatalogViewport from "./CatalogViewport.vue";

const props = defineProps<{
  frameId: string;
  src?: string | null;
  title: string;
  width: number;
  height: number;
  actual?: boolean;
  selection?: FixtureSelection;
  step?: string;
}>();
const emit = defineEmits<{
  "update:selection": [selection: FixtureSelection];
}>();

const view = useTemplateRef("view");

const channel = ref("");
const phase = ref<"connecting" | "ready" | "error" | "offline">("connecting");
const currentSelection = shallowRef<FixtureSelection>({});

const url = computed(() => {
  if (!props.src || !channel.value) {
    return;
  }
  const target = new URL(props.src, location.href);
  if (
    target.origin !== location.origin ||
    !target.pathname.endsWith("/__opendesign-fixtures/" + props.frameId) ||
    target.pathname === location.pathname
  ) {
    return;
  }
  target.searchParams.set("design-channel", channel.value);
  return target.href;
});

let revision = 0;
let booted = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let poll: AbortController | undefined;

function clearTimers() {
  clearTimeout(timer);
  poll?.abort();
  poll = undefined;
}

function reset() {
  clearTimers();
  phase.value = "connecting";
  booted = false;
  channel.value = crypto.getRandomValues(new Uint32Array(4)).join("-");
  timer = setTimeout(() => {
    phase.value = "offline";
  }, 8_000);
}

function apply() {
  const target = view.value?.$el.querySelector("iframe")?.contentWindow;
  if (!target || !booted) {
    return;
  }
  clearTimers();
  phase.value = "connecting";
  timer = setTimeout(() => {
    phase.value = "offline";
  }, 8_000);
  sendFixture(target, props.frameId, channel.value, {
    type: "apply",
    revision: ++revision,
    request: {
      selection: JSON.parse(JSON.stringify(currentSelection.value)),
      width: props.width,
      height: props.height,
      ...(props.step === undefined ? {} : { step: props.step }),
    },
  });
}

function checkConnection() {
  const fixtureUrl = url.value;
  if (!fixtureUrl) {
    return;
  }
  const controller = new AbortController();
  poll = controller;
  timer = setTimeout(async () => {
    try {
      const response = await fetch(fixtureUrl, {
        method: "HEAD",
        credentials: "omit",
        cache: "no-store",
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(3_000),
        ]),
      });
      if (!controller.signal.aborted) {
        if (response.status === 204) {
          checkConnection();
        } else {
          phase.value = "offline";
        }
      }
    } catch {
      if (!controller.signal.aborted) {
        phase.value = "offline";
      }
    }
  }, 3_000);
}

useEventListener(window, "message", (event) => {
  const target = view.value?.$el.querySelector("iframe")?.contentWindow;
  const message = fixtureMessage(
    event,
    target,
    location.origin,
    props.frameId,
    channel.value,
  );
  if (!message) {
    return;
  }
  if (message.type === "hello") {
    booted = true;
    apply();
    return;
  }
  if (message.revision !== revision) {
    return;
  }
  if (message.type === "selection") {
    currentSelection.value = message.selection;
    emit("update:selection", currentSelection.value);
  } else if (message.type === "ready" || message.type === "error") {
    clearTimers();
    phase.value = message.type;
    if (phase.value === "ready") {
      checkConnection();
    }
  }
});

watch(
  () => props.selection,
  (value) => {
    if (value !== currentSelection.value || value === undefined) {
      currentSelection.value = value ?? {};
      apply();
    }
  },
  { immediate: true },
);
watch(() => [props.width, props.height, props.step], apply);
watch(() => [props.frameId, props.src], reset);
onMounted(reset);
onScopeDispose(clearTimers);
</script>

<template>
  <p v-if="!url" role="status">
    Нужно приложение Nuxt с включённым режимом фикстур.
  </p>
  <template v-else>
    <p v-if="phase === 'connecting'" role="status">Ожидание Nuxt-фикстуры…</p>
    <p v-else-if="phase === 'offline'" role="status">
      Nuxt-фикстура недоступна. Проверьте dev-сервер и повторите запуск.
    </p>
    <p v-else-if="phase === 'error'" role="alert">Ошибка Nuxt-фикстуры.</p>
    <button type="button" class="sizes__button" @click="reset">
      Повторить запуск
    </button>
    <CatalogViewport
      v-if="phase === 'connecting' || phase === 'ready'"
      :key="channel"
      ref="view"
      :src="url"
      :title="title"
      :width="width"
      :height="height"
      :actual="actual"
      sandbox="allow-scripts allow-same-origin"
    />
  </template>
</template>
