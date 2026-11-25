<script lang="ts" setup>
import HomeScreen from "~/components/HomeScreen.vue";

useHead({ title: "Starter — главная" });
</script>

<template>
  <div>
    <HomeScreen />
    <DevOnly><LazyDesignInspector screen="screens/home/default" /></DevOnly>
  </div>
</template>
