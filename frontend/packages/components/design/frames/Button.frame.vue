<script setup lang="ts">
import type { FramePlayground } from "@starter/design-catalog/model";
import { computed } from "vue";

import Button from "../../src/components/Button.vue";

const props = defineProps<{ playground?: FramePlayground }>();

const navigationExample = computed(() =>
  props.playground?.instance === "navigation" ? props.playground : undefined,
);

const navigation = computed(
  () =>
    navigationExample.value?.bindings ?? {
      to: "/characters",
      label: "Персонажи",
    },
);
</script>

<template>
  <div class="samples">
    <Button v-bind="navigation">
      <template v-if="navigationExample?.slots.side" #side>
        <component :is="navigationExample.slots.side" />
      </template>
    </Button>
    <Button href="https://example.com" label="Внешняя ссылка" />
    <Button to="/characters" disabled label="Недоступная ссылка" />
  </div>
</template>
