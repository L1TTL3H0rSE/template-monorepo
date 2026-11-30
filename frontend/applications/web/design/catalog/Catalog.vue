<script setup lang="ts">
import { useEventListener } from "@vueuse/core";
import {
  computed,
  nextTick,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from "vue";

import CatalogSearch from "./CatalogSearch.vue";
import CatalogViewport from "./CatalogViewport.vue";
import { catalogStates, type CatalogState } from "./states";
import {
  catalogFrameHash,
  designEditorFileUrl,
} from "../../app/utils/designFrames";
import {
  artifactPreviewFile,
  type CatalogItem,
  type CatalogSection,
} from "../catalog";

const props = defineProps<{
  sections: CatalogSection[];
  projectRoot: string;
  initialSearch: string;
  editorProject?: string;
}>();

function defaults(item: CatalogItem) {
  return item.controls.map((control) => control.options[0]!.id);
}
const states = catalogStates(props.sections);
const paired = states.filter((state) => state.artifact);
const devices = {
  mobile: { label: "Телефон", viewport: { width: 390, height: 844 } },
  desktop: { label: "Компьютер", viewport: { width: 1280, height: 800 } },
} as const;
type Device = keyof typeof devices;

function stateFromLocation() {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const file = params.get("frame");
  const state =
    states.find((entry) => entry.file === file || entry.artifact === file) ??
    states[0]!;
  const requestedDevice = params.get("device");
  const device =
    requestedDevice === "mobile" || requestedDevice === "desktop"
      ? requestedDevice
      : window.matchMedia("(max-width: 640px)").matches
        ? "mobile"
        : "desktop";
  return {
    state,
    showArtifact: state.artifact === file,
    compare: Boolean(state.artifact) && params.get("compare") === "1",
    device,
  } as const;
}

const initial = stateFromLocation();
const frameLink = useTemplateRef("frameLink");

const section = shallowRef(initial.state.section);
const item = shallowRef(initial.state.item);
const values = ref([...initial.state.values]);
const showArtifact = ref(initial.showArtifact);
const compare = ref(initial.compare);
const device = ref<Device>(initial.device);

const key = computed(() => values.value.join("/"));
const artifact = computed(() => item.value.artifacts?.[key.value]);
const implementation = computed(() => item.value.frames[key.value]!);
const embedded = window.self !== window.top;
const editorUrl = computed(() => {
  const source = artifact.value ?? implementation.value;
  const url = designEditorFileUrl(props.editorProject, source);
  // Встроенное превью передаёт относительную HTML-ссылку редактору через его обработчик навигации.
  return url && embedded ? props.projectRoot + source : url;
});
const file = computed(() =>
  showArtifact.value && artifact.value ? artifact.value : implementation.value,
);
const artifactFrame = computed(() => {
  const previewFile = artifactPreviewFile(item.value, key.value);
  return previewFile ? props.projectRoot + previewFile : undefined;
});
const frame = computed(() =>
  showArtifact.value && artifactFrame.value
    ? artifactFrame.value
    : props.projectRoot + implementation.value,
);

function select(
  nextSection: CatalogSection,
  nextItem = nextSection.items[0]!,
  nextValues = defaults(nextItem),
  nextArtifact = false,
) {
  section.value = nextSection;
  item.value = nextItem;
  values.value = [...nextValues];
  showArtifact.value = nextArtifact;
}
function showVersion(asArtifact: boolean) {
  compare.value = false;
  showArtifact.value = asArtifact;
}

async function openState(state: CatalogState, asArtifact = false) {
  select(state.section, state.item, state.values, asArtifact);
  compare.value = false;
  await nextTick();
  frameLink.value?.focus();
}

watch(artifact, (path) => {
  if (!path) {
    showArtifact.value = false;
    compare.value = false;
  }
});

if (window.self === window.top) {
  useEventListener(window, "hashchange", () => {
    const location = stateFromLocation();
    select(
      location.state.section,
      location.state.item,
      location.state.values,
      location.showArtifact,
    );
    compare.value = location.compare;
    device.value = location.device;
  });
  watch([file, compare, device], ([selected, comparing, size]) => {
    const params = new URLSearchParams(catalogFrameHash(selected).slice(1));
    if (artifact.value) {
      if (comparing) {
        params.set("compare", "1");
      }
      params.set("device", size);
    }
    window.history.replaceState(
      window.history.state,
      "",
      "#" + params.toString(),
    );
  });
}
</script>

<template>
  <header class="catalog-header">
    <div class="catalog-header__mark" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none">
        <rect x="4" y="5" width="16" height="14" rx="2" />
        <path d="M4 10h16m-10 0v9" />
      </svg>
    </div>
    <h1>Витрина интерфейсов</h1>
    <CatalogSearch
      :states="states"
      :initial-search="initialSearch"
      @select="openState"
    />
  </header>
  <nav class="sections" aria-label="Разделы витрины">
    <button
      v-for="entry in sections"
      :key="entry.id"
      type="button"
      :aria-pressed="section.id === entry.id"
      @click="select(entry)"
    >
      <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <template v-if="entry.id === 'screens'">
          <rect x="3" y="4" width="14" height="10" rx="1.5" />
          <path d="M7 17h6m-3-3v3" />
        </template>
        <template v-else-if="entry.id === 'components'">
          <path d="m10 2 8 8-8 8-8-8 8-8Z" />
          <path d="M2 10h16M10 2v16" />
        </template>
        <template v-else-if="entry.id === 'tokens'">
          <circle cx="7" cy="7" r="3" />
          <circle cx="13" cy="7" r="3" />
          <circle cx="10" cy="13" r="3" />
        </template>
        <template v-else>
          <rect x="3" y="3" width="14" height="14" rx="2" />
          <path d="m8 7 5 3-5 3V7Z" />
        </template>
      </svg>
      {{ entry.title }}
    </button>
  </nav>
  <div class="workspace" :data-comparison="compare || undefined">
    <nav class="library" aria-labelledby="library-title">
      <h2 id="library-title">{{ section.title }}</h2>
      <div id="catalog-items">
        <button
          v-for="entry in section.items"
          :key="entry.id"
          type="button"
          :aria-pressed="item.id === entry.id"
          @click="select(section, entry)"
        >
          {{ entry.title }}
        </button>
        <a
          v-for="link in section.links"
          :key="link.href"
          :href="projectRoot + link.href"
          >{{ link.title }}</a
        >
        <template v-if="section.id === 'prototypes' && paired.length">
          <h3>С реализацией в Vue</h3>
          <button
            v-for="state in paired"
            :key="state.file"
            type="button"
            @click="openState(state, true)"
          >
            {{ state.item.title }} · {{ state.title }}
          </button>
        </template>
      </div>
    </nav>
    <section class="detail" aria-labelledby="frame-title">
      <header class="detail__header">
        <div>
          <h2 id="frame-title">{{ item.title }}</h2>
          <p v-if="item.description">{{ item.description }}</p>
        </div>
        <div v-if="!compare" class="frame-actions">
          <a id="frame-link" ref="frameLink" class="open-frame" :href="frame"
            >Открыть фрейм</a
          >
          <a
            v-if="editorUrl"
            class="open-frame"
            :href="editorUrl"
            :target="embedded ? undefined : '_blank'"
            rel="noopener noreferrer"
            >Редактировать в OpenDesign</a
          >
        </div>
      </header>
      <div v-if="item.controls.length" class="detail__controls">
        <label v-for="(control, index) in item.controls" :key="control.label">
          {{ control.label }}
          <select v-model="values[index]">
            <option
              v-for="option in control.options"
              :key="option.id"
              :value="option.id"
            >
              {{ option.label }}
            </option>
          </select>
        </label>
      </div>
      <div class="preview">
        <div class="preview__bar">
          <span class="preview__caption">
            <span class="preview__indicator" aria-hidden="true"></span>
            Предпросмотр
          </span>
          <div
            v-if="artifact"
            class="preview__versions"
            role="group"
            aria-label="Версия состояния"
          >
            <button
              type="button"
              :aria-pressed="!compare && !showArtifact"
              @click="showVersion(false)"
            >
              Vue · Реализация
            </button>
            <button
              type="button"
              :aria-pressed="!compare && showArtifact"
              @click="showVersion(true)"
            >
              HTML · Артефакт
            </button>
            <button
              type="button"
              :aria-pressed="compare"
              @click="compare = true"
            >
              Сравнить
            </button>
          </div>
        </div>
        <div
          v-if="artifact"
          class="preview__devices"
          role="group"
          aria-label="Размер экрана"
        >
          <button
            v-for="(size, name) in devices"
            :key="name"
            type="button"
            :aria-pressed="device === name"
            @click="device = name"
          >
            {{ size.label }} · {{ size.viewport.width }} px
          </button>
        </div>
        <template v-if="artifactFrame">
          <div
            v-if="compare"
            class="preview__comparison"
            :data-section="section.id"
          >
            <section class="preview__panel" aria-labelledby="comparison-html">
              <header class="preview__version">
                <h3 id="comparison-html">HTML · Артефакт</h3>
                <div class="frame-actions">
                  <a class="open-frame" :href="artifactFrame">Открыть HTML</a>
                  <a
                    v-if="editorUrl"
                    class="open-frame"
                    :href="editorUrl"
                    :target="embedded ? undefined : '_blank'"
                    rel="noopener noreferrer"
                    >Редактировать в OpenDesign</a
                  >
                </div>
              </header>
              <CatalogViewport
                :src="artifactFrame"
                :title="'HTML · ' + item.title"
                v-bind="devices[device].viewport"
              />
            </section>
            <section class="preview__panel" aria-labelledby="comparison-vue">
              <header class="preview__version">
                <h3 id="comparison-vue">Vue · Реализация</h3>
                <a class="open-frame" :href="projectRoot + implementation"
                  >Открыть Vue</a
                >
              </header>
              <CatalogViewport
                :src="projectRoot + implementation"
                :title="'Vue · ' + item.title"
                v-bind="devices[device].viewport"
              />
            </section>
          </div>
          <CatalogViewport
            v-else
            id="frame-preview"
            :src="frame"
            :title="'Предпросмотр — ' + item.title"
            v-bind="devices[device].viewport"
          />
        </template>
        <div v-else class="preview__surface">
          <iframe
            id="frame-preview"
            :title="'Предпросмотр — ' + item.title"
            :src="frame"
            :style="{ maxWidth: item.width + 'px', height: item.height + 'px' }"
          />
        </div>
      </div>
    </section>
  </div>
</template>

<style lang="scss" src="./catalog.scss"></style>
