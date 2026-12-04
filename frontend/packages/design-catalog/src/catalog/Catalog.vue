<script setup lang="ts">
import { useEventListener } from "@vueuse/core";
import {
  computed,
  nextTick,
  onMounted,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from "vue";

import CatalogFeedback from "./CatalogFeedback.vue";
import CatalogPlayground from "./CatalogPlayground.vue";
import CatalogSearch from "./CatalogSearch.vue";
import CatalogViewport from "./CatalogViewport.vue";
import { catalogStates, type CatalogState } from "./states";
import {
  artifactPreviewFile,
  frameHref,
  frameId,
  type CatalogItem,
  type CatalogSection,
} from "../model";
import { designEditorFileUrl } from "../urls";

const props = defineProps<{
  sections: CatalogSection[];
  projectRoot: string;
  initialSearch: string;
  editorProject?: string;
  feedbackBase?: string;
}>();

const states = catalogStates(props.sections);
const paired = states.filter((state) => state.artifact);
const devices = {
  mobile: { label: "Телефон", viewport: { width: 390, height: 844 } },
  desktop: { label: "Компьютер", viewport: { width: 1280, height: 800 } },
} as const;
type Device = keyof typeof devices;

const initial = stateFromLocation();
const host = useTemplateRef("previewHost");

const frameLink = useTemplateRef("frameLink");

const mode = ref(initial.mode);
const blend = ref(50);
const fixture = ref(initial.fixture);
const revision = location.pathname.match(/\/rev\/([0-9a-f]{64})\//u)?.[1];
const versions = ref<{ latest: string; revisions: string[] }>();
const publishedRoot = revision
  ? new URL("../../../", document.baseURI)
  : undefined;
const missingFrame = ref(initial.missing);

const section = shallowRef(initial.state.section);
const item = shallowRef(initial.state.item);
const values = ref([...initial.state.values]);
const showArtifact = ref(initial.showArtifact);
const compare = ref(initial.compare);
const device = ref<Device>(initial.device);

const key = computed(() => values.value.join("/"));
const baseArtifact = computed(() => item.value.artifacts?.[key.value]);
const matchesFixture = computed(
  () => !fixture.value || item.value.artifactFixture === fixture.value,
);
const artifact = computed(() =>
  matchesFixture.value ? baseArtifact.value : undefined,
);
const implementation = computed(() => item.value.frames[key.value]!);
const referenceVersion = computed(
  () => item.value.referenceVersions?.[artifact.value ?? implementation.value],
);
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
const vueFrame = computed(() => {
  const url = new URL(
    frameHref(implementation.value, props.projectRoot),
    document.baseURI,
  );
  if (fixture.value && frameId(implementation.value)) {
    url.searchParams.set("fixture", fixture.value);
  }
  return url.href;
});

const frame = computed(() =>
  showArtifact.value && artifactFrame.value
    ? artifactFrame.value
    : vueFrame.value,
);

function defaults(item: CatalogItem) {
  return item.controls.map((control) => control.options[0]!.id);
}

function stateFromLocation() {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const file = params.get("frame");
  const match = states.find(
    (entry) =>
      entry.file === file ||
      frameId(entry.file) === file ||
      entry.artifact === file,
  );
  const state = match ?? states[0]!;
  const fixture = params.get("fixture") ?? undefined;
  const paired = Boolean(
    state.artifact && (!fixture || fixture === state.item.artifactFixture),
  );
  const requestedDevice = params.get("device");
  const device =
    requestedDevice === "mobile" || requestedDevice === "desktop"
      ? requestedDevice
      : window.matchMedia("(max-width: 640px)").matches
        ? "mobile"
        : "desktop";
  return {
    state,
    missing: file !== null && !match ? file : null,
    showArtifact: Boolean(
      paired && (state.artifact === file || params.get("side") === "html"),
    ),
    compare: paired && params.get("compare") === "1",
    mode:
      params.get("mode") === "overlay"
        ? "overlay"
        : params.get("mode") === "wipe"
          ? "wipe"
          : "side",
    fixture,
    device,
  } as const;
}

function locationAssign(version: string) {
  window.location.assign(revisionUrl(version));
}
function revisionUrl(version: string) {
  return new URL(
    "rev/" + version + "/index.html" + location.search + location.hash,
    publishedRoot,
  ).href;
}

const optionsFor = (index: number) =>
  item.value.controls[index]!.options.filter((option) =>
    Object.keys(item.value.frames).some(
      (key) =>
        key
          .split("/")
          .slice(0, index + 1)
          .join("/") === [...values.value.slice(0, index), option.id].join("/"),
    ),
  );
function chooseOption(index: number, value: string) {
  const prefix = [...values.value.slice(0, index), value];
  const keys = Object.keys(item.value.frames).map((k) => k.split("/"));
  const suffix = [...prefix, ...values.value.slice(index + 1)];
  values.value =
    keys.find((k) => k.join("/") === suffix.join("/")) ??
    keys.find((k) => prefix.every((v, i) => k[i] === v)) ??
    values.value;
  fixture.value = undefined;
}

function select(
  nextSection: CatalogSection,
  nextItem = nextSection.items[0]!,
  nextValues = defaults(nextItem),
  nextArtifact = false,
) {
  missingFrame.value = null;
  fixture.value = undefined;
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

onMounted(async () => {
  if (!publishedRoot) {
    return;
  }
  try {
    const response = await fetch(new URL("revisions.json", publishedRoot));
    if (response.ok) {
      versions.value = await response.json();
    }
  } catch {
    /* Архив можно открыть отдельно от списка версий. */
  }
});

watch(artifact, (path) => {
  if (!path) {
    showArtifact.value = false;
    compare.value = false;
  }
});

if (window.self === window.top) {
  useEventListener(window, "hashchange", () => {
    const location = stateFromLocation();
    if (location.missing !== null) {
      missingFrame.value = location.missing;
      return;
    }
    select(
      location.state.section,
      location.state.item,
      location.state.values,
      location.showArtifact,
    );
    compare.value = location.compare;
    device.value = location.device;
    mode.value = location.mode;
    fixture.value = location.fixture;
  });
  watch(
    [file, compare, device, missingFrame, mode, fixture],
    ([selected, comparing, size, missing, layout, selectedFixture]) => {
      if (missing !== null) {
        return;
      }
      const params = new URLSearchParams(location.hash.slice(1));
      const id = frameId(implementation.value) ?? selected;
      const previous = params.get("frame");
      if (previous && (frameId(previous) ?? previous) !== id) {
        params.delete("thread");
      }
      params.set("frame", id);
      params.set("device", size);
      if (!comparing && artifact.value) {
        params.set("side", showArtifact.value ? "html" : "vue");
      } else {
        params.delete("side");
      }
      if (comparing) {
        params.set("compare", "1");
        params.set("mode", layout);
      } else {
        params.delete("compare");
        params.delete("mode");
      }
      if (selectedFixture) {
        params.set("fixture", selectedFixture);
      } else {
        params.delete("fixture");
      }
      window.history.replaceState(
        window.history.state,
        "",
        "#" + params.toString(),
      );
    },
  );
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
    <label v-if="revision && versions" class="revision"
      >Ревизия
      <select
        :value="revision"
        @change="locationAssign(($event.target as HTMLSelectElement).value)"
      >
        <option
          v-for="version in versions.revisions"
          :key="version"
          :value="version"
        >
          {{ version === versions.latest ? "Текущая" : "Архив" }} ·
          {{ version.slice(0, 10) }}
        </option>
      </select> </label
    ><span v-else-if="revision">Ревизия {{ revision.slice(0, 10) }}</span>
    <CatalogSearch
      :states="states"
      :initial-search="initialSearch"
      @select="openState"
    />
  </header>
  <main v-if="missingFrame !== null" class="detail">
    <h2>Фрейм не найден или устарел</h2>
    <p>
      <code>{{ missingFrame }}</code>
    </p>
    <button type="button" @click="select(sections[0]!)">
      Перейти в каталог
    </button>
  </main>
  <nav v-else class="sections" aria-label="Разделы витрины">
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
  <div
    v-if="missingFrame === null"
    class="workspace"
    :data-comparison="compare || undefined"
  >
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
          <select
            :value="values[index]"
            @change="
              chooseOption(index, ($event.target as HTMLSelectElement).value)
            "
          >
            <option
              v-for="option in optionsFor(index)"
              :key="option.id"
              :value="option.id"
            >
              {{ option.label }}
            </option>
          </select>
        </label>
      </div>
      <p v-if="baseArtifact && !matchesFixture">
        Для этой фикстуры доступен Vue.
        <button
          type="button"
          class="open-frame"
          @click="
            fixture = undefined;
            compare = true;
          "
        >
          Сравнить на эталонных данных
        </button>
      </p>
      <div ref="previewHost" class="preview">
        <div class="preview__bar">
          <span class="preview__caption">
            <span class="preview__indicator" aria-hidden="true"></span>
            Предпросмотр<span v-if="referenceVersion">
              · Эталон {{ referenceVersion }}</span
            >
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
        <div class="preview__devices" role="group" aria-label="Размер экрана">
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
        <div v-if="compare" class="preview__devices">
          <label
            >Сравнение
            <select v-model="mode">
              <option value="side">Рядом</option>
              <option value="overlay">Наложение</option>
              <option value="wipe">Шторка</option>
            </select></label
          >
          <label v-if="mode !== 'side'"
            >{{ mode === "wipe" ? "Положение шторки" : "Прозрачность Vue" }}
            <input v-model.number="blend" type="range" min="0" max="100" />
            {{ blend }}%</label
          >
        </div>
        <template v-if="artifactFrame">
          <div
            v-if="compare"
            class="preview__comparison"
            :data-section="section.id"
            :data-mode="mode"
            :style="{ '--blend': blend + '%', '--opacity': blend / 100 }"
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
                data-feedback-side="html"
                :title="'HTML · ' + item.title"
                v-bind="devices[device].viewport"
              />
            </section>
            <section class="preview__panel" aria-labelledby="comparison-vue">
              <header class="preview__version">
                <h3 id="comparison-vue">Vue · Реализация</h3>
                <a class="open-frame" :href="vueFrame">Открыть Vue</a>
              </header>
              <CatalogViewport
                :src="vueFrame"
                data-feedback-side="vue"
                :title="'Vue · ' + item.title"
                v-bind="devices[device].viewport"
              />
            </section>
          </div>
          <CatalogViewport
            v-else
            id="frame-preview"
            :src="frame"
            :data-feedback-side="showArtifact ? 'html' : 'vue'"
            :title="'Предпросмотр — ' + item.title"
            v-bind="devices[device].viewport"
          />
        </template>
        <CatalogViewport
          v-else
          id="frame-preview"
          :src="frame"
          :data-feedback-side="frameId(implementation) ? 'vue' : 'html'"
          :title="'Предпросмотр — ' + item.title"
          v-bind="devices[device].viewport"
        />
      </div>
      <CatalogFeedback
        v-if="revision && feedbackBase"
        :host="host"
        :base="feedbackBase"
        :frame="frameId(implementation) ?? implementation"
        :state="(frameId(implementation) ?? implementation).split('/').at(-1)!"
        :revision="revision"
        :device="device"
        :fixture="fixture"
        :mode="compare ? mode : showArtifact ? 'html' : 'vue'"
      />
      <CatalogPlayground
        v-if="item.primitive"
        :key="item.primitive"
        :primitive="item.primitive"
        :project-root="projectRoot"
        :frame-url="vueFrame"
      />
    </section>
  </div>
</template>

<style lang="scss" src="./catalog.scss"></style>
