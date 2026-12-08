<script setup lang="ts">
import { toRef } from "vue";

import {
  usePlaygroundPreview,
  type PreviewCell,
  type PreviewEvent,
} from "../playgroundBridge";

const props = defineProps<{
  frameUrl: string;
  cells: PreviewCell[];
  title: string;
}>();
const emit = defineEmits<{
  model: [cell: string, name: string, value: unknown];
  evidence: [event: PreviewEvent];
}>();

const { iframe, url, restart } = usePlaygroundPreview(
  () => props.frameUrl,
  toRef(props, "cells"),
  (...args) => emit("model", ...args),
  (event) => emit("evidence", event),
);

function sampleHtml() {
  return (
    iframe.value?.contentDocument?.querySelector(".sample")?.innerHTML ?? ""
  );
}

defineExpose({ restart, sampleHtml });
</script>

<template>
  <iframe :key="url" ref="iframe" :src="url" :title="title" />
</template>
