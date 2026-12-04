<script setup lang="ts">
import { useResizeObserver } from "@vueuse/core";
import { computed, onScopeDispose, ref, useTemplateRef } from "vue";

defineOptions({ inheritAttrs: false });

const props = defineProps<{
  src: string;
  title: string;
  width: number;
  height: number;
}>();

const canvas = useTemplateRef("canvas");

const availableWidth = ref(0);

const scale = computed(() => Math.min(1, availableWidth.value / props.width));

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
  <div ref="canvas" class="preview__surface">
    <div
      class="preview__viewport"
      :style="{ width: width * scale + 'px', height: height * scale + 'px' }"
    >
      <iframe
        v-bind="$attrs"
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
