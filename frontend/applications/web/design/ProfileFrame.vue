<script setup lang="ts">
import { exampleCharacters } from "../app/adapters/mock/characters";
import CharacterProfileScreen from "../app/components/CharacterProfileScreen.vue";
import type { ProfileState } from "../app/utils/designFrames";

defineProps<{ state: string }>();
const character = exampleCharacters[0]!;

async function rename(id: string, name: string) {
  return { ...character, id, name };
}
</script>

<template>
  <CharacterProfileScreen
    :character="character"
    :rename="rename"
    :initial-state="state as ProfileState"
  />
</template>
