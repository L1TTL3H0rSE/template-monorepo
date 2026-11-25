<script lang="ts" setup>
import HomeScreen from "~/components/HomeScreen.vue";

useHead({ title: "Starter — главная" });
const config = useRuntimeConfig();
</script>

<template>
  <HomeScreen :project-url="config.public.opendesignProjectUrl" />
</template>
