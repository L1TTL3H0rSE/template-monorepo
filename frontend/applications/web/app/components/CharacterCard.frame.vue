<script setup lang="ts">
import { ref } from "vue";

import CharacterCard from "./CharacterCard.vue";
import { exampleCharacters } from "../adapters/mock/characters";

const removed = ref(false);

async function remove() {
  removed.value = true;
}
</script>

<template>
  <div style="max-width: 420px">
    <CharacterCard
      v-if="!removed"
      :character="exampleCharacters[0]!"
      :remove="remove"
    />
    <p v-else role="status">Карточка удалена.</p>
  </div>
</template>
