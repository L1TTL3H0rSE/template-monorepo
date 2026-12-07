<script setup lang="ts">
import ErrorScreen from "#screens/error/ErrorScreen.vue";

defineProps<{ state: string }>();

function goHome() {
  window.location.assign("frame.html?frame=screens/home/default");
}
</script>

<template>
  <ErrorScreen :status-code="Number(state)" :go-home="goHome" />
</template>
