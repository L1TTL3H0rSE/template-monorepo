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
import { safeScreen } from "../liveProtocol";
import CatalogViewport from "./CatalogViewport.vue";
import type { CaptureProfile } from "../profiles";

const props = defineProps<{
  frameId: string;
  src?: string | null;
  title: string;
  width: number;
  height: number;
  actual?: boolean;
  selection?: FixtureSelection;
  step?: string;
  native?: boolean;
  capture?: boolean;
  profile?: CaptureProfile;
}>();
const emit = defineEmits<{
  "update:selection": [selection: FixtureSelection];
}>();

const view = useTemplateRef("view");

const channel = ref("");
const phase = ref<"connecting" | "ready" | "error" | "offline">("connecting");
const currentSelection = shallowRef<FixtureSelection>({});
const observedFrame = ref("");
const observedElement = ref("");

const unexpectedFrame = computed(() =>
  phase.value === "offline" && observedFrame.value !== props.frameId
    ? safeScreen(observedFrame.value)
    : undefined,
);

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
let inspect: MutationObserver | undefined;
let inspectionEvents: AbortController | undefined;

function clearTimers() {
  clearTimeout(timer);
  poll?.abort();
  poll = undefined;
  inspect?.disconnect();
  inspectionEvents?.abort();
}

function reset() {
  clearTimers();
  phase.value = "connecting";
  observedFrame.value = "";
  observedElement.value = "";
  booted = false;
  channel.value = crypto.getRandomValues(new Uint32Array(4)).join("-");
  timer = setTimeout(
    () => {
      phase.value = "offline";
    },
    props.native ? 20_000 : 8_000,
  );
}

function apply() {
  const target = view.value?.$el.querySelector("iframe")?.contentWindow;
  if (!target || !booted) {
    return;
  }
  clearTimers();
  phase.value = "connecting";
  timer = setTimeout(
    () => {
      phase.value = "offline";
    },
    props.native ? 20_000 : 8_000,
  );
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

function inspectRoute(doc: Document) {
  const { element, fixture } = currentSelection.value;
  const update = () => {
    // Вложенная панель Nuxt DevTools закрывает часть приложения и искажает
    // результаты axe. В родительской вкладке инструменты остаются доступны.
    const tools = doc.querySelector<HTMLElement>("nuxt-devtools-frame");
    if (tools) {
      tools.hidden = true;
    }
    const marker = doc.querySelector<HTMLElement>("[data-design-screen]");
    const screen = marker?.dataset.designScreen ?? "";
    if (phase.value === "connecting") {
      if (
        !marker ||
        screen !== props.frameId ||
        (fixture && marker.dataset.designFixture !== fixture)
      ) {
        observedFrame.value = screen;
        return;
      }
      clearTimeout(timer);
      phase.value = "ready";
      checkConnection();
      if (typeof element === "string" && /^[\w-]+$/u.test(element)) {
        const selected = doc.querySelector<HTMLElement>(
          '[data-design-element="' + element + '"]',
        );
        if (selected) {
          selected.scrollIntoView({ block: "nearest" });
          (
            selected.querySelector<HTMLElement>(
              "input,button,select,textarea",
            ) ?? selected
          ).focus({ preventScroll: true });
          observedElement.value = element;
        }
      }
    } else if (screen !== observedFrame.value) {
      observedElement.value = "";
    }
    observedFrame.value = screen;
  };
  inspect = new MutationObserver(update);
  inspect.observe(doc.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["data-design-screen", "data-design-fixture"],
  });
  inspectionEvents = new AbortController();
  doc.addEventListener(
    "focusin",
    (event) => {
      const node = event.target as HTMLElement | null;
      observedElement.value =
        node?.closest<HTMLElement>("[data-design-element]")?.dataset
          .designElement ?? "";
    },
    { signal: inspectionEvents.signal },
  );
  update();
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
  } else if (message.type === "ready" && props.native && target) {
    inspectRoute(target.document);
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
      if (props.native && channel.value) {
        reset();
      } else {
        apply();
      }
    }
  },
  { immediate: true },
);
watch(
  () => [props.width, props.height, props.step],
  () => {
    // После перехода активен настоящий маршрут. Размер меняется у самого iframe.
    if (!props.native) {
      apply();
    }
  },
);
watch(() => [props.frameId, props.src], reset);
onMounted(reset);
onScopeDispose(clearTimers);
</script>

<template>
  <span
    v-if="native"
    hidden
    :data-design-app-state="phase"
    :data-design-app-id="frameId"
    :data-design-unexpected-frame="unexpectedFrame"
  />
  <p v-if="!url" role="status">
    Нужно приложение Nuxt с включённым режимом фикстур.
  </p>
  <template v-else>
    <p v-if="phase === 'connecting'" role="status">Ожидание Nuxt-фикстуры…</p>
    <p v-else-if="unexpectedFrame" role="alert">
      Nuxt открыл <code>{{ unexpectedFrame }}</code> вместо
      <code>{{ frameId }}</code
      >. Проверьте маршрут и данные фикстуры.
    </p>
    <p v-else-if="phase === 'offline'" role="status">
      Nuxt-фикстура недоступна. Проверьте dev-сервер и повторите запуск.
    </p>
    <p v-else-if="phase === 'error'" role="alert">Ошибка Nuxt-фикстуры.</p>
    <p v-if="native && !capture && phase === 'ready'" role="status">
      Nuxt · <code>{{ observedFrame || "Переход между экранами" }}</code>
      <template v-if="observedElement">
        · Элемент <code>{{ observedElement }}</code></template
      >
    </p>
    <button v-if="!capture" type="button" class="sizes__button" @click="reset">
      Повторить запуск
    </button>
    <CatalogViewport
      v-if="phase === 'connecting' || phase === 'ready'"
      :key="channel"
      ref="view"
      :src="url"
      :profile="profile"
      :title="title"
      :data-design-native="native ? frameId : undefined"
      :width="width"
      :height="height"
      :actual="actual"
      sandbox="allow-scripts allow-same-origin"
    />
  </template>
</template>
