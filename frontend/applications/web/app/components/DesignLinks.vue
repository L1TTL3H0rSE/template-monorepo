<script lang="ts" setup>
import { computed } from "vue";

import { designFileUrl } from "~/utils/designFrames";

const props = defineProps<{
  projectUrl?: string;
  files: { label: string; file: string }[];
}>();

const links = computed(() =>
  props.files
    .map(({ label, file }) => ({
      label,
      href: designFileUrl(props.projectUrl, `opendesign-build/v1/${file}.html`),
    }))
    .filter((link) => link.href),
);
</script>

<template>
  <details v-if="links.length">
    <summary>Открыть в OpenDesign</summary>
    <ul>
      <li v-for="link in links" :key="link.href">
        <a :href="link.href" target="_blank" rel="noopener noreferrer">{{
          link.label
        }}</a>
      </li>
    </ul>
  </details>
</template>
