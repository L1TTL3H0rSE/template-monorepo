<script setup lang="ts">
import { useResizeObserver } from "@vueuse/core";
import { computed, onScopeDispose, ref, useTemplateRef, watch } from "vue";

import { previewRevision } from "./previewRevision";
import { applyAppearance, appearanceName, type Overrides } from "../appearance";
import type { CaptureProfile } from "../profiles";

defineOptions({ inheritAttrs: false });

const props = defineProps<{
  src: string;
  title: string;
  width: number;
  actual?: boolean;
  sandboxHtml?: boolean;
  height: number;
  profile?: CaptureProfile;
  overrides?: Overrides;
}>();

const canvas = useTemplateRef("canvas");
const surface = useTemplateRef("surface");

const availableWidth = ref(0);
const unavailable = ref(false);
const ready = ref(false);

const isolated = computed(
  () => new URL(props.src, document.baseURI).origin !== location.origin,
);
const signature = computed(() =>
  JSON.stringify([
    props.src,
    props.profile,
    props.overrides,
    previewRevision(props.src),
  ]),
);
const handshake = computed(() => {
  if (
    !props.sandboxHtml ||
    isolated.value ||
    (!props.profile && !props.overrides)
  ) {
    return;
  }
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
  return {
    nonce,
    name: appearanceName(location.origin, nonce, props),
    signature: signature.value,
  };
});

watch(
  handshake,
  (channel, _, onCleanup) => {
    ready.value = false;
    unavailable.value = false;
    if (!channel) {
      return;
    }
    function acknowledge(event: MessageEvent) {
      if (
        event.origin === "null" &&
        event.source &&
        event.source === surface.value?.contentWindow &&
        event.data?.kind === "opendesign:appearance" &&
        event.data.nonce === channel!.nonce
      ) {
        ready.value = true;
      }
    }
    window.addEventListener("message", acknowledge);
    onCleanup(() => window.removeEventListener("message", acknowledge));
  },
  { immediate: true },
);

const scale = computed(() =>
  props.actual ? 1 : Math.min(1, availableWidth.value / props.width),
);

let resizeFrame = 0;
function configure(event: Event) {
  unavailable.value = false;
  if (!props.profile && !props.overrides) {
    return;
  }
  const root = (event.currentTarget as HTMLIFrameElement).contentDocument
    ?.documentElement;
  if (!root) {
    unavailable.value = true;
    return;
  }
  try {
    applyAppearance(root, props);
  } catch {
    unavailable.value = true;
  }
}

useResizeObserver(canvas, ([entry]) => {
  const width = entry!.contentRect.width;
  cancelAnimationFrame(resizeFrame);
  if (width !== availableWidth.value) {
    resizeFrame = requestAnimationFrame(() => {
      availableWidth.value = width;
    });
  }
});
onScopeDispose(() => cancelAnimationFrame(resizeFrame));
</script>

<template>
  <div ref="canvas" class="preview__surface" :data-actual="actual || undefined">
    <div
      class="preview__viewport"
      :style="{ width: width * scale + 'px', height: height * scale + 'px' }"
    >
      <iframe
        ref="surface"
        :key="signature"
        :name="handshake?.name"
        v-bind="$attrs"
        :sandbox="
          isolated
            ? 'allow-scripts allow-same-origin'
            : sandboxHtml
              ? 'allow-scripts allow-forms'
              : undefined
        "
        :credentialless="isolated ? '' : undefined"
        :src="src"
        :title="title"
        :width="width"
        :height="height"
        :style="{
          width: width + 'px',
          height: height + 'px',
          transform: 'scale(' + scale + ')',
        }"
        @load="configure"
      />
    </div>
    <p
      v-if="(profile || overrides) && unavailable && !ready"
      role="status"
      class="appearance-warning"
    >
      Условия просмотра не применились. Проверьте этот кадр через design:review.
    </p>
  </div>
</template>

<style lang="scss" scoped>
.appearance-warning {
  position: sticky;
  bottom: 0;
  background: var(--surface);
  padding: 0.75rem;
  border: 1px solid var(--line);
  font-size: 0.875rem;
  grid-column: 1/-1;
}
</style>
