<script setup lang="ts">
import { useResizeObserver } from "@vueuse/core";
import { computed, onScopeDispose, ref, useTemplateRef } from "vue";

defineOptions({ inheritAttrs: false });

const props = defineProps<{
  src: string;
  title: string;
  width: number;
  actual?: boolean;
  height: number;
}>();

const canvas = useTemplateRef("canvas");

const availableWidth = ref(0);

const isolated = computed(
  () => new URL(props.src, document.baseURI).origin !== location.origin,
);

const scale = computed(() =>
  props.actual ? 1 : Math.min(1, availableWidth.value / props.width),
);

let resizeFrame = 0;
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
        v-bind="$attrs"
        :sandbox="isolated ? 'allow-scripts allow-same-origin' : undefined"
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
      />
    </div>
  </div>
</template>
