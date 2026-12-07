<script setup lang="ts">
import { registry } from "virtual:design-project";
import { computed } from "vue";

const props = defineProps<{ to: string }>();
const current = new URLSearchParams(location.search).get("frame") ?? "";
const active = computed(
  () => registry.frames.get(current)?.descriptor.activeRoute === props.to,
);
const target = computed(() => {
  const match = registry.routes.get(props.to);
  if (!match) {
    return;
  }
  const query = new URLSearchParams({ frame: match.frame });
  if (match.fixture) {
    query.set("fixture", match.fixture);
  }
  return "frame.html?" + query;
});
</script>
<template>
  <a
    v-if="target"
    :href="target"
    :class="{ 'router-link-active': active }"
    :aria-current="active ? 'page' : undefined"
    ><slot
  /></a>
  <a v-else role="link" aria-disabled="true"><slot /> (сценарий недоступен)</a>
</template>
