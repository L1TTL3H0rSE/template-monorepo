<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{ to: string }>();
const group = document.querySelector<HTMLElement>("#frame")?.dataset.group;
const home = computed(() => props.to === "/");
const active = computed(
  () => group === (home.value ? "screens/home" : "screens/characters"),
);
</script>

<template>
  <a
    :href="
      home
        ? '../../screens/home/default.html'
        : '../../screens/characters/list.html'
    "
    :class="{ 'router-link-active': active }"
    :aria-current="active ? 'page' : undefined"
    ><slot
  /></a>
</template>
