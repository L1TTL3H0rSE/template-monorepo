<script setup lang="ts">
import { useEventListener } from "@vueuse/core";
import { nextTick, onErrorCaptured, onMounted, ref, shallowRef } from "vue";

import {
  fixtureMessage,
  sendFixture,
  type FixtureRequest,
  type FixtureSelection,
} from "./appFixtureProtocol";

const props = defineProps<{
  frameId: string;
  openRoute?: (request: FixtureRequest) => Promise<void>;
}>();

const active = shallowRef<{ revision: number; request: FixtureRequest }>();
const failure = shallowRef(false);
const preview = ref(false);
let channel: string | null = null;

function send(payload: Parameters<typeof sendFixture>[3]) {
  if (preview.value && channel) {
    sendFixture(window.parent, props.frameId, channel, payload);
  }
}

function publish(revision: number, selection: FixtureSelection) {
  if (active.value?.revision === revision && !failure.value) {
    send({
      type: "selection",
      revision,
      selection: JSON.parse(JSON.stringify(selection)),
    });
  }
}

async function ready(revision: number) {
  await nextTick();
  if (active.value?.revision === revision && !failure.value) {
    send({ type: "ready", revision });
  }
}

useEventListener("message", async (event) => {
  if (!preview.value) {
    return;
  }
  const message = fixtureMessage(
    event,
    window.parent,
    location.origin,
    props.frameId,
    channel,
  );
  if (
    message?.type !== "apply" ||
    message.revision <= (active.value?.revision ?? 0)
  ) {
    return;
  }
  failure.value = false;
  active.value = message;
  if (props.openRoute) {
    // Маршрут размонтирует стартовую страницу. Подтверждение всё ещё
    // адресовано тому же iframe и той же ревизии запроса витрины.
    try {
      await props.openRoute(message.request);
      await ready(message.revision);
    } catch {
      if (message.revision === active.value?.revision) {
        failure.value = true;
        send({ type: "error", revision: message.revision });
      }
    }
  }
});

onErrorCaptured(() => {
  failure.value = true;
  if (active.value) {
    send({ type: "error", revision: active.value.revision });
  }
  return false;
});
onMounted(() => {
  const suffix = "/__opendesign-fixtures/" + props.frameId;
  const path = location.pathname;
  if (
    window.parent === window ||
    !path.endsWith(suffix) ||
    !document.referrer
  ) {
    return;
  }
  const showcasePath = path.slice(0, -suffix.length) + "/__opendesign/";
  const referrer = new URL(document.referrer);
  if (
    referrer.origin !== location.origin ||
    ![showcasePath, showcasePath + "index.html"].includes(referrer.pathname)
  ) {
    return;
  }
  channel = new URLSearchParams(location.search).get("design-channel");
  preview.value = channel !== null;
  send({ type: "hello" });
});
</script>

<template>
  <slot
    v-if="active && !failure"
    :key="active.revision"
    :request="active.request"
    :ready="ready.bind(null, active.revision)"
    :publish="publish.bind(null, active.revision)"
  />
  <p v-else-if="failure" role="alert">Ошибка Nuxt-фикстуры.</p>
  <p v-else-if="!preview">Откройте фикстуру из витрины OpenDesign.</p>
</template>
