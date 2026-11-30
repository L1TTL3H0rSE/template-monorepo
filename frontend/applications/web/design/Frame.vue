<script setup lang="ts">
import CharacterFrame from "./CharacterFrame.vue";
import ComponentFrame from "./ComponentFrame.vue";
import ProfileFrame from "./ProfileFrame.vue";
import TokenFrame from "./TokenFrame.vue";
import ErrorScreen from "../app/components/ErrorScreen.vue";
import HomeScreen from "../app/components/HomeScreen.vue";
import AppLayout from "../app/layouts/default.vue";

defineProps<{ group: string; state: string }>();

function goHome() {
  window.location.assign("../home/default.html");
}
</script>

<template>
  <ErrorScreen
    v-if="group === 'screens/error'"
    :status-code="Number(state)"
    :go-home="goHome"
  />
  <AppLayout v-else-if="group.startsWith('screens/')">
    <HomeScreen v-if="group === 'screens/home'" />
    <ProfileFrame
      v-else-if="group === 'screens/character-profile'"
      :state="state"
    />
    <CharacterFrame v-else :state="state" />
  </AppLayout>
  <main v-else class="sample">
    <TokenFrame v-if="group === 'foundations/tokens'" :state="state" />
    <ComponentFrame v-else :group="group" :state="state" />
  </main>
</template>

<style>
.sample {
  padding: var(--spacing-07);
}
.samples {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-05);
}
.field-samples {
  display: grid;
  gap: var(--spacing-04);
  max-width: 320px;
}
</style>
