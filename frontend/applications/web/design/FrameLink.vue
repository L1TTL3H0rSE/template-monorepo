<script setup lang="ts">
import { computed } from "vue";

import { exampleCharacters } from "../app/adapters/mock/characters";

const props = defineProps<{ to: string }>();
const group = document.querySelector<HTMLElement>("#frame")?.dataset.group;
const home = computed(() => props.to === "/");
const profile = computed(() => props.to.startsWith("/characters/"));
const demoProfile = computed(
  () => props.to === `/characters/${exampleCharacters[0]!.id}`,
);
const active = computed(
  () =>
    !profile.value &&
    group === (home.value ? "screens/home" : "screens/characters"),
);
</script>

<template>
  <span v-if="profile && !demoProfile"><slot /></span>
  <a
    v-else
    :href="
      home
        ? '../../screens/home/default.html'
        : profile
          ? '../../screens/character-profile/view.html'
          : '../../screens/characters/list.html'
    "
    :class="{ 'router-link-active': active }"
    :aria-current="active ? 'page' : undefined"
    ><slot
  /></a>
</template>
