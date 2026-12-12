<script setup lang="ts">
import { useIntersectionObserver } from "@vueuse/core";
import { computed, ref, useTemplateRef } from "vue";

import type { BoardItem } from "./board";
import CatalogViewport from "./CatalogViewport.vue";
import { boardDocument } from "../appearance";
import type { CaptureProfile } from "../profiles";

const props = defineProps<{
  item: BoardItem;
  src: string;
  title: string;
  active: boolean;
  profile?: CaptureProfile;
}>();

const host = useTemplateRef("host");

const visible = ref(false);
const interacted = ref(false);

const displaySrc = computed(() => {
  // Отдельно размещённая копия rev/<hash>/ может быть смонтирована в корне
  // хостинга. Наличие производных файлов задаёт тип сборки, а не её адрес.
  const exported =
    !__DESIGN_DEV__ && window.openDesignCatalog?.editable === false;
  if (
    !props.profile ||
    (!props.item.revision && !exported) ||
    props.item.side !== "html"
  ) {
    return props.src;
  }
  const url = new URL(props.src, document.baseURI);
  if (url.origin === location.origin) {
    url.pathname = boardDocument(url.pathname);
  }
  return url.href;
});

useIntersectionObserver(host, ([entry]) => {
  visible.value = !!entry?.isIntersecting;
});
</script>

<template>
  <div
    ref="host"
    class="board-stage"
    :style="{ '--ratio': item.width + '/' + item.height }"
  >
    <p v-if="item.profile && !profile" role="status">
      Профиль {{ item.profile }} недоступен для этой версии.
    </p>
    <CatalogViewport
      v-else-if="visible || interacted || active"
      :profile="profile"
      :src="displaySrc"
      :title="title"
      :width="item.width"
      :height="item.height"
      :sandbox-html="item.side === 'html'"
      @focus="interacted = true"
      @blur="interacted = false"
    />
  </div>
</template>

<style scoped lang="scss">
.board-stage {
  width: 100%;
  max-height: 28rem;
  overflow: auto;
  background: var(--canvas);
  aspect-ratio: var(--ratio);
  min-height: 12rem;
  display: grid;
  grid-template-columns: minmax(0, 1fr);

  :deep(.preview__surface) {
    padding: 0;
    min-height: auto;
    align-items: start;
  }

  :deep(iframe) {
    display: block;
    border: 0;
    background: var(--surface);
  }
}
</style>
