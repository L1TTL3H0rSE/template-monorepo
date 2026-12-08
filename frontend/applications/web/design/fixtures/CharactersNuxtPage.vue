<script setup lang="ts">
import CharactersNuxtFixture from "./CharactersNuxtFixture.vue";

import NuxtFixtureHost from "#opendesign-fixture";
</script>

<template>
  <NuxtFixtureHost
    v-slot="{ request, ready, publish }"
    frame-id="screens/characters/list"
  >
    <CharactersNuxtFixture
      :request="request"
      @ready="ready"
      @selection="publish"
    />
  </NuxtFixtureHost>
</template>
