<script setup lang="ts">
import { useComponentsConfig } from "@starter/components";

defineProps<{ to: string }>();

const { linkComponent } = useComponentsConfig();
</script>

<template>
  <component :is="linkComponent" v-if="linkComponent" :to="to"
    ><slot
  /></component>
  <a v-else :href="to"><slot /></a>
</template>
