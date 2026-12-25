<script setup lang="ts">
import { useEventListener } from "@vueuse/core";
import { appFixtures, appRoutes } from "virtual:design-metadata";
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onMounted,
  onScopeDispose,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from "vue";

import {
  acceptedFor,
  acceptedResource,
  type AcceptedState,
} from "./acceptedStates";
import { isolatedArtifactHref } from "../artifact-preview";
import AppFixturePreview from "./AppFixturePreview.vue";
import { archivedArtifacts } from "./archivedArtifacts";
import type { BoardItem } from "./board";
import { describeObservation } from "../scenarioObservation";
import { scenarioCheckpoint } from "../scenarios";
import CatalogCoverage from "./CatalogCoverage.vue";
import CatalogFeedback from "./CatalogFeedback.vue";
import CatalogPlayground from "./CatalogPlayground.vue";
import CatalogSearch from "./CatalogSearch.vue";
import CatalogViewport from "./CatalogViewport.vue";
import CatalogWorkbench from "./CatalogWorkbench.vue";
import ComparisonLab, { type ComparisonSource } from "./ComparisonLab.vue";
import { figmaUrl } from "../figma";
import ViewportControls from "./ViewportControls.vue";
import {
  artifactPreviewHref,
  matchesArtifactFixture,
  frameHref,
  frameId,
  type CatalogItem,
  type CatalogSection,
} from "../model";
import { exactSize, resolveSize, type Viewports } from "../viewports";
import { catalogStates, stableStateId, type CatalogState } from "./states";
import type { AuditResult, AuditSelection } from "../accessibility.mts";
import { requestDesignAudit, requestDesignTimeline } from "../auditRequest";
import type { TimelineResult } from "../timeline.mts";
import { designEditorFileUrl, isArtifactHtmlPath } from "../urls";

const props = defineProps<{
  sections: CatalogSection[];
  projectRoot: string;
  initialSearch: string;
  viewports: Viewports;
  editorProject?: string;
  feedbackBase?: string;
}>();

const StateHistory = defineAsyncComponent(() => import("./StateHistory.vue"));
const CatalogCreateState = __DESIGN_DEV__
  ? defineAsyncComponent(() => import("./CatalogCreateState.vue"))
  : undefined;
const CatalogTask = __DESIGN_DEV__
  ? defineAsyncComponent(() => import("./CatalogTask.vue"))
  : undefined;
const CatalogTokens = __DESIGN_DEV__
  ? defineAsyncComponent(() => import("./CatalogTokens.vue"))
  : undefined;
const taskOpen = ref(false);
const taskCard = shallowRef<BoardItem>();
const ScenarioRecorder = __DESIGN_DEV__
  ? defineAsyncComponent(() => import("./ScenarioRecorder.vue"))
  : undefined;
const ElementInspector = __DESIGN_DEV__
  ? defineAsyncComponent(() => import("./ElementInspector.vue"))
  : undefined;
const ScenarioTimeline = __DESIGN_DEV__
  ? defineAsyncComponent(() => import("./ScenarioTimeline.vue"))
  : undefined;
const states = catalogStates(props.sections);
const paired = states.filter((state) => state.artifact);
const actual = ref(false);
const settingsOpen = ref(false);

const revision = location.pathname.match(
  /\/rev\/([0-9a-f]{64})\/opendesign-build\/index\.html$/u,
)?.[1];
const publishedRoot = revision
  ? new URL("../../../", document.baseURI)
  : undefined;
const initial = stateFromLocation();
const host = useTemplateRef("previewHost");
const libraryItems = useTemplateRef("libraryItems");
const checksHost = useTemplateRef("checksHost");
const experimentHost = useTemplateRef("experimentHost");
const frameLink = useTemplateRef("frameLink");

const mode = ref(initial.mode);
const blend = ref(50);
const fixture = ref(initial.fixture);
const versions = ref<{ latest: string; revisions: string[] }>();
const accepted = shallowRef<AcceptedState[]>();
const reference = ref(initial.reference);
const referenceStatus = ref("");
const archived = shallowRef<ReturnType<typeof archivedArtifacts>>();
const missingFrame = ref(initial.missing);

const section = shallowRef(initial.state.section);
const item = shallowRef(initial.state.item);
const values = ref([...initial.state.values]);
const showArtifact = ref(initial.showArtifact);
const compare = ref(initial.compare);
const device = ref(initial.device);
const profileId = ref(initial.profile);
const appOpen = ref(initial.application);
const element = ref(initial.element);

const experiment = shallowRef<ComparisonSource[]>();

const artifactRevision = ref(0);
const audit = shallowRef<AuditResult>();
const timeline = shallowRef<TimelineResult>();
const timing = ref(false);
const auditError = ref("");
const checks = ref<Record<string, string>>({});
const auditing = ref(false);
const comparisonScenarioSide = ref<AuditSelection["side"]>("vue");
let auditController: AbortController | undefined;
const replayTitles = {
  assertion: "Сценарий пройден",
  smoke: "Действия выполнены без проверки результата",
  recording: "Черновик воспроизведён",
};

const variants = ref(new Map<string, string>());

const profile = computed(() =>
  props.viewports.profiles?.find((p) => p.id === profileId.value),
);
const viewport = computed(() => {
  const { width, height } = resolveSize(props.viewports, device.value)!;
  return { width, height, actual: actual.value, profile: profile.value };
});

const key = computed(() => values.value.join("/"));
const implementation = computed(() => item.value.frames[key.value]!);
const appFrame = computed(() => frameId(implementation.value) ?? "");
const hasFixture = computed(() => Object.hasOwn(appFixtures, appFrame.value));
const hasRoute = computed(() => appRoutes.includes(appFrame.value));
const routeAvailable = computed(
  () => hasRoute.value && !!appFixtures[appFrame.value],
);
const nativeOpen = computed(() => appOpen.value && routeAvailable.value);
const routeSelection = computed(() => ({
  fixture: fixture.value,
  element: element.value,
}));

const targets = computed(() => item.value.artifactTargets?.[key.value]);
const variant = computed({
  get() {
    return variants.value.get(
      JSON.stringify([implementation.value, fixture.value]),
    );
  },
  set(id: string | undefined) {
    const key = JSON.stringify([implementation.value, fixture.value]);
    if (id) {
      variants.value.set(key, id);
    } else {
      variants.value.delete(key);
    }
  },
});
const target = computed(() =>
  variant.value
    ? targets.value?.find((t) => t.id === variant.value)
    : targets.value?.find((t) =>
        matchesArtifactFixture(item.value, fixture.value, key.value, t.id),
      ),
);
const baseArtifact = computed(
  () => target.value?.entry ?? item.value.artifacts?.[key.value],
);
const archivedArtifact = computed(() =>
  archived.value?.get(frameId(implementation.value) ?? implementation.value),
);
const selectedFixture = computed(
  () => fixture.value ?? item.value.artifactFixture,
);
const matchesFixture = computed(() =>
  matchesArtifactFixture(
    item.value,
    fixture.value,
    key.value,
    target.value?.id ?? variant.value,
  ),
);
const artifact = computed(() =>
  matchesFixture.value ? baseArtifact.value : undefined,
);
const referenceVersion = computed(() =>
  reference.value
    ? archivedArtifact.value?.version
    : (target.value?.version ??
      item.value.referenceVersions?.[artifact.value ?? implementation.value]),
);
// null означает «ожидает принятия», undefined — журнал недоступен или не нужен.
const acceptedBase = computed(() =>
  accepted.value &&
  (baseArtifact.value || !frameId(implementation.value)) &&
  item.value.purpose !== "documentation"
    ? (acceptedFor(
        accepted.value,
        frameId(implementation.value) ?? implementation.value,
        viewport.value,
        { fixture: fixture.value, initial: item.value.artifactFixture },
        variant.value,
      ) ?? null)
    : undefined,
);
const development = __DESIGN_DEV__;
const embedded = !development && window.self !== window.top;
const editorUrl = computed(() => {
  if (reference.value && (compare.value || showArtifact.value)) {
    return;
  }
  const source = artifact.value ?? implementation.value;
  if (!__DESIGN_COMMON__ && source.startsWith("design-system/")) {
    return designEditorFileUrl(
      __DESIGN_SHARED_EDITOR_URL__ ?? undefined,
      source,
    );
  }
  const url = designEditorFileUrl(props.editorProject, source);
  // Встроенное превью передаёт относительную HTML-ссылку редактору через его обработчик навигации.
  return url && embedded ? props.projectRoot + source : url;
});
const file = computed(() =>
  showArtifact.value && artifact.value ? artifact.value : implementation.value,
);
const artifactFrame = computed(() => {
  if (reference.value) {
    const archived = archivedArtifact.value;
    if (!archived) {
      return;
    }
    const fixture = selectedFixture.value;
    if (!fixture && archived.artifactFixture) {
      return;
    }
    return archived.href(fixture, target.value?.id);
  }
  const previewFile = artifactPreviewHref(
    item.value,
    key.value,
    fixture.value,
    target.value?.id ?? variant.value,
  );
  if (!matchesFixture.value || !previewFile) {
    return;
  }
  const source = previewSource(previewFile, !!target.value?.resources?.length);
  if (!source) {
    return;
  }
  const url = new URL(source, document.baseURI);
  if (artifactRevision.value) {
    url.searchParams.set("design-revision", String(artifactRevision.value));
  }
  return url.href;
});
const comparing = computed(
  () => !nativeOpen.value && compare.value && !!artifactFrame.value,
);
const archivedMissing = computed(() =>
  archivedArtifact.value
    ? "В архивном HTML нет выбранной фикстуры. Показан Vue текущей ревизии."
    : "В этой ревизии нет HTML-эталона для выбранного состояния.",
);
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

const figmaRefs = computed(() => item.value.figma?.[key.value] ?? []);
const comparisonSources = computed(() => {
  const result: ComparisonSource[] = [
    { id: "vue", label: "Vue", src: vueFrame.value },
  ];
  if (artifactFrame.value) {
    result.push({
      id: "html",
      label: reference.value
        ? "HTML · " + reference.value.slice(0, 10)
        : "HTML",
      src: artifactFrame.value,
    });
  }
  for (const option of targets.value ?? []) {
    const link = artifactPreviewHref(
      item.value,
      key.value,
      fixture.value,
      option.id,
    );
    const src = link && previewSource(link, !!option.resources?.length);
    if (src) {
      result.push({
        id: "variant-" + option.id,
        label: option.label,
        src,
      });
    }
  }
  for (const ref of figmaRefs.value) {
    if (ref.snapshot) {
      result.push({
        id: ["figma", ref.file, ref.node, ref.revision].join("-"),
        label: "Figma · " + ref.variant + " · " + ref.revision,
        src: props.projectRoot + ref.snapshot,
        figma: ref,
      });
    }
  }
  if (reference.value && publishedRoot && frameId(implementation.value)) {
    const previous = new URL(
      "rev/" + reference.value + "/opendesign-build/frame.html",
      publishedRoot,
    );
    previous.search = new URL(vueFrame.value).search;
    result.push({
      id: "previous",
      label: "Vue · " + reference.value.slice(0, 10),
      src: previous.href,
    });
    const current = artifactPreviewHref(
      item.value,
      key.value,
      fixture.value,
      variant.value,
    );
    if (current) {
      result.push({
        id: "current-html",
        label: "HTML · текущий",
        src: props.projectRoot + current,
      });
    }
  }
  return result;
});
const frame = computed(() =>
  showArtifact.value && artifactFrame.value
    ? artifactFrame.value
    : vueFrame.value,
);
const auditSide = computed<AuditSelection["side"]>(() => {
  if (nativeOpen.value) {
    return "nuxt";
  }
  return (showArtifact.value && artifactFrame.value) ||
    !frameId(implementation.value)
    ? "html"
    : "vue";
});
const scenarioSide = computed(() =>
  comparing.value ? comparisonScenarioSide.value : auditSide.value,
);
const scenarioFlows = computed(() =>
  (item.value.scenarios?.[key.value] ?? []).map((flow) => ({
    ...flow,
    checkpointOnly: scenarioSide.value === "html" && !flow.htmlReplay,
  })),
);

function openElementTask(marker: string) {
  taskCard.value = undefined;
  element.value = marker;
  taskOpen.value = true;
  void nextTick(() =>
    document
      .getElementById("design-task")
      ?.scrollIntoView({ block: "nearest" }),
  );
}
function openBoardTask(card: BoardItem) {
  const state = states.find(
    (s) => stableStateId(s) === card.id || s.file === card.id,
  );
  if (!development || !state || card.revision) {
    return;
  }
  select(state.section, state.item, state.values, card.side === "html");
  reference.value = undefined;
  compare.value = false;
  profileId.value = card.profile ?? "";
  device.value = exactSize(card);
  fixture.value = card.fixture;
  variant.value = card.variant;
  taskCard.value = card;
  taskOpen.value = true;
  void nextTick(() => frameLink.value?.scrollIntoView({ block: "start" }));
}

function previewSource(file: string, linked: boolean) {
  return linked && __DESIGN_ARTIFACT_ORIGIN__
    ? isolatedArtifactHref(__DESIGN_ARTIFACT_ORIGIN__, file)
    : new URL(props.projectRoot + file, document.baseURI).href;
}
function stepLink(id: string, fixture?: string, variant?: string) {
  const match = states.find((s) => frameId(s.file) === id && s.artifact);
  if (!match) {
    return;
  }
  const url = new URL(location.href);
  const params = new URLSearchParams({
    frame: id,
    side: "html",
    device: device.value,
  });
  if (profileId.value) {
    params.set("profile", profileId.value);
  }
  if (fixture) {
    params.set("fixture", fixture);
  }
  if (variant) {
    params.set("variant", variant);
  }
  url.hash = params.toString();
  return url.href;
}

function jumpTo(section: HTMLElement | null) {
  section?.focus({ preventScroll: true });
  section?.scrollIntoView({ block: "start" });
}

function cancelAudit() {
  auditController?.abort();
  auditController = undefined;
  auditing.value = false;
}

async function checkAccessibility(
  side: AuditSelection["side"],
  scenario?: string,
  through?: number,
  transition = false,
) {
  if (auditController) {
    return;
  }
  if (profileId.value && !profile.value) {
    auditError.value = "Для проверки выберите доступный профиль.";
    return;
  }
  const controller = new AbortController();
  auditController = controller;
  auditing.value = true;
  timing.value = transition;
  timeline.value = undefined;
  audit.value = undefined;
  auditError.value = "";
  try {
    const selection = {
      id: frameId(implementation.value) ?? implementation.value,
      device: device.value,
      profile: profile.value?.id,
      variant: target.value?.id,
      fixture: fixture.value,
    };
    if (transition && scenario) {
      const result = await requestDesignTimeline(
        document.baseURI,
        { ...selection, scenario },
        controller.signal,
      );
      if (auditController === controller) {
        timeline.value = result;
      }
      return;
    }
    const result = await requestDesignAudit(
      document.baseURI,
      { ...selection, side, scenario, through },
      controller.signal,
    );
    if (auditController === controller) {
      audit.value = result;
      if (result.checkpoint) {
        return;
      }
      checks.value[
        JSON.stringify([
          appFrame.value || implementation.value,
          viewport.value,
          fixture.value ?? item.value.artifactFixture,
        ])
      ] =
        result.violations.length || result.scenarioResult?.passed === false
          ? "Ошибка"
          : (result.scenarioResult
              ? replayTitles[result.scenarioResult.kind]
              : "Доступность проверена") +
            " · " +
            side;
    }
  } catch (error) {
    if (auditController === controller) {
      auditError.value = error instanceof Error ? error.message : String(error);
    }
  } finally {
    if (auditController === controller) {
      auditController = undefined;
      auditing.value = false;
    }
  }
}

variant.value = initial.variant;
if (development) {
  watch(
    [
      implementation,
      comparing,
      auditSide,
      scenarioSide,
      fixture,
      device,
      profileId,
      variant,
    ],
    () => {
      cancelAudit();
      audit.value = undefined;
      timeline.value = undefined;
      auditError.value = "";
    },
  );
  onScopeDispose(cancelAudit);
}

function defaults(item: CatalogItem) {
  return item.controls.map((control) => control.options[0]!.id);
}

function archivedRevision(value: string | null) {
  if (publishedRoot && value && value !== revision && isRevisionId(value)) {
    return value;
  }
}

function isRevisionId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
}

function stateFromLocation() {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const file = params.get("frame");
  const match =
    states.find(
      (entry) => entry.file === file || stableStateId(entry) === file,
    ) ??
    states.find(
      (entry) => entry.artifact === file || entry.legacyArtifact === file,
    );
  const state = match ?? states[0]!;
  const profile = params.get("profile") ?? "";
  const configured = props.viewports.profiles?.find((p) => p.id === profile);
  const fixture = params.get("fixture") ?? configured?.fixture;
  const reference = archivedRevision(params.get("reference"));
  const paired = Boolean(
    reference ||
    (state.artifact &&
      matchesArtifactFixture(
        state.item,
        fixture,
        state.values.join("/"),
        params.get("variant") ?? undefined,
      )),
  );
  const requestedDevice = params.get("device") ?? configured?.device;
  const device =
    requestedDevice && resolveSize(props.viewports, requestedDevice)
      ? requestedDevice
      : (props.viewports.initial ??
        (window.innerWidth <= props.viewports.compact ? "mobile" : "desktop"));
  return {
    state,
    profile,
    variant: params.get("variant") ?? undefined,
    application: params.get("runtime") === "nuxt",
    element: params.get("element") ?? undefined,
    missing: file !== null && !match ? file : null,
    showArtifact: Boolean(
      paired &&
      (state.artifact === file ||
        state.legacyArtifact === file ||
        params.get("side") === "html"),
    ),
    compare: paired && params.get("compare") === "1",
    mode:
      params.get("mode") === "overlay"
        ? "overlay"
        : params.get("mode") === "wipe"
          ? "wipe"
          : "side",
    fixture,
    reference,
    device,
  } as const;
}
function chooseProfile(id: string) {
  const previous = profile.value;
  profileId.value = id;
  if (profile.value?.device) {
    device.value = profile.value.device;
  }
  if (profile.value?.fixture || previous?.fixture === fixture.value) {
    fixture.value = profile.value?.fixture;
  }
}

function chooseReference(value: string) {
  reference.value = archivedRevision(value);
  if (reference.value) {
    compare.value = true;
  }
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
function referenceFeedbackUrl(version: string) {
  const url = new URL(revisionUrl(version));
  const params = new URLSearchParams(url.hash.slice(1));
  for (const key of ["reference", "thread", "compare", "mode"]) {
    params.delete(key);
  }
  params.set("side", "html");
  url.hash = params.toString();
  return url.href;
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
}

function select(
  nextSection: CatalogSection,
  nextItem = nextSection.items[0]!,
  nextValues = defaults(nextItem),
  nextArtifact = false,
) {
  missingFrame.value = null;
  taskCard.value = undefined;
  appOpen.value = false;
  element.value = undefined;
  fixture.value = undefined;
  section.value = nextSection;
  item.value = nextItem;
  values.value = [...nextValues];
  showArtifact.value = nextArtifact;
}

function showVersion(asArtifact: boolean) {
  appOpen.value = false;
  compare.value = false;
  showArtifact.value = asArtifact;
}

async function compareExperiment({
  artifact,
  preview,
}: {
  artifact: string;
  preview: string;
}) {
  const url = new URL(preview, document.baseURI);
  const local = new URL("frame.html", document.baseURI);
  if (
    !development ||
    !artifact.startsWith("prototypes/") ||
    !isArtifactHtmlPath(artifact) ||
    url.origin !== local.origin ||
    url.pathname !== local.pathname ||
    url.searchParams.get("playground") !== "1"
  ) {
    return;
  }
  experiment.value = [
    { id: "vue", label: "Vue · параметры Playground", src: url.href },
    { id: "html", label: "HTML · черновик", src: props.projectRoot + artifact },
  ];
  await nextTick();
  experimentHost.value?.scrollIntoView({ block: "start" });
}

async function openState(state: CatalogState, asArtifact = false) {
  select(state.section, state.item, state.values, asArtifact);
  compare.value = false;
  await nextTick();
  frameLink.value?.focus();
}

watch([implementation, fixture], () => {
  experiment.value = undefined;
});
const hot = import.meta.hot;
if (hot) {
  const refresh = () => artifactRevision.value++;
  hot.on("design:system-updated", refresh);
  // Макет могли принять и из консоли.
  hot.on("design:decided", loadAccepted);
  onScopeDispose(() => {
    hot.off("design:system-updated", refresh);
    hot.off("design:decided", loadAccepted);
  });
}

async function loadAccepted() {
  // Сборку можно открыть и до публикации, тогда журнала рядом с ней нет.
  const root = development ? document.baseURI : publishedRoot;
  if (!root) {
    return;
  }
  try {
    const response = await fetch(new URL(acceptedResource, root), {
      cache: "no-store",
    });
    const states: unknown = response.ok && (await response.json());
    accepted.value = Array.isArray(states) ? states : undefined;
  } catch {
    accepted.value = undefined;
  }
}

onMounted(async () => {
  void loadAccepted();
  if (!publishedRoot) {
    return;
  }
  try {
    const response = await fetch(new URL("revisions.json", publishedRoot));
    if (response.ok) {
      const index = (await response.json()) as {
        latest?: unknown;
        revisions?: unknown;
      } | null;
      if (isRevisionId(index?.latest) && Array.isArray(index?.revisions)) {
        versions.value = {
          latest: index.latest,
          revisions: index.revisions.filter(isRevisionId),
        };
      }
    }
  } catch {
    /* Архив можно открыть отдельно от списка версий. */
  }
});

// На телефоне список горизонтальный. Переход из поиска не должен увозить
// страницу по вертикали или оставлять выбранный экран за краем списка.
watch(
  [libraryItems, item],
  ([list]) => {
    if (!list || list.scrollWidth <= list.clientWidth) {
      return;
    }
    const active = list.querySelector('[aria-pressed="true"]');
    if (!active) {
      return;
    }
    const area = list.getBoundingClientRect();
    const current = active.getBoundingClientRect();
    if (current.left < area.left || current.width > area.width) {
      list.scrollLeft += current.left - area.left;
    } else if (current.right > area.right) {
      list.scrollLeft += current.right - area.right;
    }
  },
  { flush: "post" },
);

watch([artifact, reference], ([path, archive]) => {
  if (!archive && !path) {
    showArtifact.value = false;
    compare.value = false;
  }
});

watch(
  reference,
  async (id, _, onCleanup) => {
    archived.value = undefined;
    referenceStatus.value = "";
    if (!id || !publishedRoot) {
      return;
    }
    const abort = new AbortController();
    onCleanup(() => abort.abort());
    const root = new URL("rev/" + id + "/", publishedRoot);
    referenceStatus.value = "Загружаем каталог HTML-эталонов…";
    try {
      const response = await fetch(
        new URL("opendesign-build/catalog-data.js", root),
        {
          signal: abort.signal,
        },
      );
      if (!response.ok) {
        throw new Error("Каталог ревизии недоступен.");
      }
      const source = await response.text();
      if (!abort.signal.aborted) {
        archived.value = archivedArtifacts(source, root);
        referenceStatus.value = "";
      }
    } catch {
      if (!abort.signal.aborted) {
        referenceStatus.value =
          "Каталог HTML-эталонов этой ревизии недоступен.";
      }
    }
  },
  { immediate: true },
);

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
    profileId.value = location.profile;
    appOpen.value = location.application;
    element.value = location.element;
    mode.value = location.mode;
    fixture.value = location.fixture;
    if (location.variant) {
      variant.value = location.variant;
    }
    reference.value = location.reference;
  });
  watch(
    [
      file,
      compare,
      device,
      missingFrame,
      mode,
      fixture,
      implementation,
      reference,
      showArtifact,
      variant,
      appOpen,
      element,
      profileId,
    ],
    ([, comparing, size, missing, layout, selectedFixture]) => {
      if (missing !== null) {
        return;
      }
      const params = new URLSearchParams(location.hash.slice(1));
      const id = stableStateId({
        file: implementation.value,
        item: item.value,
        values: values.value,
      });
      const previous = params.get("frame");
      if (
        previous &&
        previous !== implementation.value &&
        (frameId(previous) ?? previous) !== id
      ) {
        params.delete("thread");
      }
      params.set("frame", id);
      params.set("device", size);
      if (profileId.value) {
        params.set("profile", profileId.value);
      } else {
        params.delete("profile");
      }
      if (appOpen.value && hasFixture.value) {
        params.set("runtime", "nuxt");
      } else {
        params.delete("runtime");
      }
      if (element.value) {
        params.set("element", element.value);
      } else {
        params.delete("element");
      }
      if (target.value) {
        params.set("variant", target.value.id);
      } else {
        params.delete("variant");
      }
      if (
        !nativeOpen.value &&
        !comparing &&
        (artifactFrame.value || reference.value)
      ) {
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
      if (reference.value) {
        params.set("reference", reference.value);
      } else {
        params.delete("reference");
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
    <a v-if="development" href="./preview.html">Черновой предпросмотр</a>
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
    <CatalogCoverage
      :feedback-base="feedbackBase"
      :states="states"
      :viewport="viewport"
      :checks="checks"
      :published-root="publishedRoot"
      :current="appFrame || implementation"
      :fixture="selectedFixture"
      :revision="revision"
      :accepted="accepted"
      @select="openState"
    />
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
    <StateHistory
      v-if="revision && publishedRoot"
      :key="missingFrame"
      :root="publishedRoot"
      :revision="revision"
      :missing="missingFrame"
      :states="states"
    />
    <button type="button" @click="select(sections[0]!)">
      Перейти в каталог
    </button>
  </main>
  <div v-else class="catalog-tools">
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
    <CatalogWorkbench
      :id="appFrame || implementation"
      :title="item.title"
      :source="baseArtifact ?? implementation"
      :states="states"
      :reference="reference"
      :fixture="fixture"
      :variant="target?.id ?? variant"
      :has-vue="!!appFrame"
      :can-compare="!!artifactFrame"
      :project-root="projectRoot"
      :width="viewport.width"
      :height="viewport.height"
      :profile="profileId || undefined"
      :viewports="viewports"
      :revision="revision"
      :published-root="publishedRoot"
      @task="openBoardTask"
    />
  </div>
  <div
    v-if="missingFrame === null"
    class="workspace"
    :data-comparison="comparing || undefined"
  >
    <nav class="library" aria-labelledby="library-title">
      <h2 id="library-title">{{ section.title }}</h2>
      <div id="catalog-items" ref="libraryItems">
        <template v-for="(entry, index) in section.items" :key="entry.id">
          <h3 v-if="entry.automatic && !section.items[index - 1]?.automatic">
            Без именованных состояний
          </h3>
          <button
            type="button"
            :aria-pressed="item.id === entry.id"
            @click="select(section, entry)"
          >
            {{ entry.title }}
          </button>
        </template>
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
        <div
          v-if="development || (!comparing && !nativeOpen)"
          class="frame-actions"
        >
          <button
            v-if="development"
            type="button"
            class="open-frame"
            :aria-expanded="taskOpen"
            :aria-controls="taskOpen ? 'design-task' : undefined"
            @click="taskOpen = !taskOpen"
          >
            Задача агенту
          </button>
          <a
            v-if="!comparing && !nativeOpen"
            id="frame-link"
            ref="frameLink"
            class="open-frame"
            :href="frame"
            >Открыть фрейм</a
          >
          <a
            v-if="!comparing && !nativeOpen && editorUrl"
            class="open-frame"
            :href="editorUrl"
            :target="embedded ? undefined : '_blank'"
            rel="noopener noreferrer"
            >Редактировать в OpenDesign</a
          >
        </div>
      </header>
      <CatalogTask
        v-if="development && taskOpen"
        :frame="appFrame || implementation"
        :title="item.title"
        :device="device"
        :profile="profileId || undefined"
        :fixture="fixture"
        :variant="target?.id ?? variant"
        :nuxt="nativeOpen"
        :board="taskCard"
        :element="element"
        :revision="reference"
        :scenarios="item.scenarios?.[key]"
        @detach="taskCard = undefined"
      />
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
      <p v-if="!reference && baseArtifact && !matchesFixture">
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
      <div ref="previewHost" class="preview" tabindex="-1">
        <div class="preview__bar">
          <span class="preview__caption">
            <span class="preview__indicator" aria-hidden="true"></span>
            Предпросмотр<span v-if="referenceVersion">
              · Эталон {{ referenceVersion }}</span
            >
            <span
              v-if="acceptedBase"
              :title="
                [acceptedBase.revision, acceptedBase.owner, acceptedBase.reason]
                  .filter(Boolean)
                  .join(' · ')
              "
            >
              · Макет принят {{ acceptedBase.date }}</span
            >
            <span v-else-if="acceptedBase === null"> · Ожидает принятия</span>
          </span>
          <div
            v-if="artifactFrame || hasRoute"
            class="preview__versions"
            role="group"
            aria-label="Версия состояния"
          >
            <button
              type="button"
              :aria-pressed="!nativeOpen && !compare && !showArtifact"
              @click="showVersion(false)"
            >
              Vue · Реализация
            </button>
            <button
              v-if="artifactFrame"
              type="button"
              :aria-pressed="!nativeOpen && !compare && showArtifact"
              @click="showVersion(true)"
            >
              HTML · Артефакт
            </button>
            <button
              v-if="routeAvailable"
              type="button"
              :aria-pressed="nativeOpen"
              @click="
                showVersion(false);
                appOpen = true;
              "
            >
              Nuxt · Маршрут
            </button>
            <button
              v-if="artifactFrame"
              type="button"
              :aria-pressed="comparing"
              @click="
                appOpen = false;
                compare = true;
              "
            >
              Сравнить
            </button>
          </div>
          <button
            v-if="development"
            type="button"
            class="preview__jump"
            @click="jumpTo(checksHost)"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none">
              <path d="m3 6 2 2 4-4M3 16l2 2 4-4M13 6h8m-8 10h8" />
            </svg>
            Проверки
          </button>
        </div>
        <p v-if="nativeOpen" class="preview__notice">
          В приложении работают маршруты, макет страницы и хранилище Nuxt.
          Данные тестовые. Запросов к серверу приложения нет.
        </p>
        <div
          v-if="
            revision &&
            (versions?.revisions.some((id) => id !== revision) || reference)
          "
          class="preview__devices"
        >
          <label>
            Ревизия HTML-эталона
            <select
              :value="reference ?? ''"
              @change="
                chooseReference(($event.target as HTMLSelectElement).value)
              "
            >
              <option value="">Та же, что у Vue</option>
              <option
                v-if="reference && !versions?.revisions.includes(reference)"
                :value="reference"
              >
                {{ reference === acceptedBase?.revision ? "Принятая · " : ""
                }}{{ reference.slice(0, 10) }}
              </option>
              <option
                v-for="id in versions?.revisions.filter(
                  (id) => id !== revision,
                )"
                :key="id"
                :value="id"
              >
                {{ id === acceptedBase?.revision ? "Принятая · " : ""
                }}{{ id.slice(0, 10) }}
              </option>
            </select>
          </label>
        </div>
        <p
          v-if="reference && (referenceStatus || !artifactFrame)"
          role="status"
        >
          {{ referenceStatus || archivedMissing }}
        </p>
        <p v-else-if="reference && (comparing || showArtifact) && feedbackBase">
          Комментарии к архивному HTML доступны в
          <a :href="referenceFeedbackUrl(reference)">его ревизии</a>.
        </p>
        <div v-if="targets?.length && !reference" class="preview__devices">
          <span v-if="variant && !target" role="status"
            >Вариант «{{ variant }}» недоступен. Выберите другой.</span
          >
          <label
            >Вариант HTML
            <select
              :value="target?.id"
              @change="variant = ($event.target as HTMLSelectElement).value"
            >
              <option
                v-for="option in targets"
                :key="option.id"
                :disabled="
                  !matchesArtifactFixture(item, fixture, key, option.id)
                "
                :value="option.id"
              >
                {{ option.label }}
              </option>
            </select></label
          >
          <button type="button" @click="artifactRevision++">
            Сбросить макет
          </button>
        </div>
        <button
          class="preview__settings-toggle"
          type="button"
          aria-controls="preview-settings"
          :aria-expanded="settingsOpen"
          @click="settingsOpen = !settingsOpen"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none">
            <path d="M4 7h3m5 0h8M4 17h8m5 0h3" />
            <circle cx="9.5" cy="7" r="2.5" />
            <circle cx="14.5" cy="17" r="2.5" />
          </svg>
          {{ viewport.width }} × {{ viewport.height }} ·
          {{
            profile?.label ||
            (profileId ? "Профиль недоступен" : "Размер и условия")
          }}
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
        <div
          id="preview-settings"
          class="preview__settings"
          :data-expanded="settingsOpen || undefined"
        >
          <ViewportControls
            v-model="device"
            v-model:actual="actual"
            :sizes="viewports"
          />
          <div
            v-if="viewports.profiles?.length || profileId"
            class="preview__devices"
          >
            <label
              >Условия
              <select
                :value="profileId"
                @change="
                  chooseProfile(($event.target as HTMLSelectElement).value)
                "
              >
                <option value="">По умолчанию</option>
                <option
                  v-if="profileId && !profile"
                  :value="profileId"
                  disabled
                >
                  {{ profileId }} · недоступен
                </option>
                <option
                  v-for="entry of viewports.profiles"
                  :key="entry.id"
                  :value="entry.id"
                >
                  {{ entry.label }}
                </option>
              </select></label
            >
            <span v-if="profileId && !profile" role="status"
              >В проекте нет такого профиля.</span
            >
            <span v-if="profile" class="profile-note"
              >DPR, локаль, часовой пояс и режим анимации браузера
              воспроизводятся при проверке.</span
            >
          </div>
          <div v-if="comparing" class="preview__devices">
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
        </div>
        <AppFixturePreview
          v-if="nativeOpen"
          :key="appFrame + profileId"
          :frame-id="appFrame"
          :src="appFixtures[appFrame]"
          :title="'Nuxt · ' + item.title"
          :selection="routeSelection"
          native
          v-bind="viewport"
        />
        <template v-else-if="artifactFrame">
          <div
            v-if="comparing"
            class="preview__comparison"
            :data-section="section.id"
            :data-mode="mode"
            :style="{ '--blend': blend + '%', '--opacity': blend / 100 }"
          >
            <section class="preview__panel" aria-labelledby="comparison-html">
              <header class="preview__version">
                <h3 id="comparison-html">
                  HTML · Артефакт<span v-if="reference">
                    · {{ reference.slice(0, 10) }}</span
                  >
                </h3>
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
                :data-feedback-side="reference ? undefined : 'html'"
                :title="'HTML · ' + item.title"
                v-bind="viewport"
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
                v-bind="viewport"
              />
            </section>
          </div>
          <CatalogViewport
            v-else
            id="frame-preview"
            :src="frame"
            :data-feedback-side="
              showArtifact ? (reference ? undefined : 'html') : 'vue'
            "
            :title="'Предпросмотр — ' + item.title"
            v-bind="viewport"
          />
        </template>
        <CatalogViewport
          v-else
          id="frame-preview"
          :src="frame"
          :data-feedback-side="frameId(implementation) ? 'vue' : 'html'"
          :title="'Предпросмотр — ' + item.title"
          v-bind="viewport"
        />
        <section
          v-if="development"
          ref="checksHost"
          class="preview__checks"
          aria-label="Проверки и сценарии"
          tabindex="-1"
        >
          <div class="preview__checks-heading">
            <h3>Проверки и сценарии</h3>
            <button type="button" @click="jumpTo(host)">К макету ↑</button>
          </div>
          <p v-if="hasRoute && !routeAvailable" class="preview__notice">
            Маршрут Nuxt доступен только в витрине запущенного приложения.
          </p>
          <div class="preview__devices">
            <button v-if="auditing" type="button" @click="cancelAudit">
              Отменить проверку
            </button>
            <button
              v-if="!comparing"
              type="button"
              :disabled="auditing"
              @click="checkAccessibility(auditSide)"
            >
              Проверить доступность
            </button>
            <template v-else>
              <button
                type="button"
                :disabled="auditing"
                @click="checkAccessibility('html')"
              >
                Проверить доступность HTML
              </button>
              <button
                type="button"
                :disabled="auditing"
                @click="checkAccessibility('vue')"
              >
                Проверить доступность Vue
              </button>
            </template>
          </div>
          <template v-if="frameId(implementation)">
            <div
              v-if="comparing && scenarioFlows.length"
              class="preview__devices"
            >
              <label
                >Сторона сценария
                <select v-model="comparisonScenarioSide">
                  <option value="vue">Vue</option>
                  <option value="html">HTML</option>
                </select>
              </label>
            </div>
            <div
              v-for="flow in scenarioFlows"
              :key="flow.id"
              class="preview__devices"
            >
              <button
                type="button"
                :disabled="
                  auditing || (flow.checkpointOnly && !scenarioCheckpoint(flow))
                "
                @click="checkAccessibility(scenarioSide, flow.id)"
              >
                {{ flow.checkpointOnly ? "Проверить кадр HTML" : "Запустить" }}
                ·
                {{ flow.title }}
              </button>
              <button
                v-if="
                  flow.timeline &&
                  flow.htmlReplay &&
                  artifactFrame &&
                  !nativeOpen &&
                  !reference
                "
                type="button"
                :disabled="auditing"
                @click="checkAccessibility('vue', flow.id, undefined, true)"
              >
                Сравнить переход HTML и Vue
              </button>
              <button
                v-for="(step, i) in flow.steps"
                :key="i"
                :disabled="
                  auditing ||
                  (flow.checkpointOnly && !scenarioCheckpoint(flow, i + 1))
                "
                type="button"
                :title="
                  step.action +
                  ' · ' +
                  ('name' in step ? step.name || step.role : step.element)
                "
                @click="checkAccessibility(scenarioSide, flow.id, i + 1)"
              >
                {{ flow.checkpointOnly ? "Кадр" : "До шага" }} {{ i + 1 }}
              </button>
              <span v-if="flow.checkpointOnly">
                {{
                  flow.steps.some((step) => step.htmlFrame)
                    ? "Доступны только контрольные кадры."
                    : "У сценария нет контрольных кадров."
                }}
                Действия в HTML не выполняются.
              </span>
            </div>
            <ScenarioRecorder
              v-if="!nativeOpen && (comparing || !showArtifact)"
              :key="implementation"
              :host="host"
              :frame="frameId(implementation)!"
              :fixture="fixture"
            />
          </template>
          <ElementInspector
            v-if="!reference"
            :key="
              JSON.stringify([
                appFrame || implementation,
                fixture,
                device,
                profileId,
                auditSide,
                comparing,
                variant,
                reference,
              ])
            "
            :host="host"
            :frame="appFrame || implementation"
            :fixture="fixture"
            :variant="target?.id ?? variant"
            :side="auditSide"
            :comparing="comparing"
            @task="openElementTask"
          />
          <div class="preview__result" aria-live="polite">
            <p v-if="auditing">
              {{ timing ? "Снимаем фазы перехода…" : "Проверяем доступность…" }}
            </p>
            <p v-else-if="auditError">{{ auditError }}</p>
            <ScenarioTimeline
              v-else-if="timeline"
              :timeline="timeline"
              @close="timeline = undefined"
            />
            <template v-else-if="audit">
              <details
                v-if="audit.scenarioResult"
                class="catalog-disclosure"
                open
              >
                <summary>
                  {{
                    audit.scenarioResult.passed
                      ? replayTitles[audit.scenarioResult.kind]
                      : "Сценарий остановлен"
                  }}
                  · {{ audit.scenarioResult.id }}
                </summary>
                <ol>
                  <li
                    v-for="step in audit.scenarioResult.results"
                    :key="step.step"
                  >
                    {{ step.expected.action }} ·
                    {{
                      "name" in step.expected
                        ? step.expected.name || step.expected.role
                        : step.expected.element
                    }}
                    — {{ step.passed ? "выполнено" : step.reason }}
                    <small v-if="step.actual">{{
                      describeObservation(step.actual)
                    }}</small>
                    <a
                      v-if="
                        step.expected.htmlFrame &&
                        stepLink(step.expected.htmlFrame)
                      "
                      :href="
                        stepLink(
                          step.expected.htmlFrame,
                          step.expected.htmlFixture ?? audit.fixture,
                          step.expected.htmlVariant,
                        )
                      "
                      >Открыть HTML шага</a
                    >
                  </li>
                </ol>
                <img
                  v-if="audit.screenshot"
                  :src="audit.screenshot"
                  alt="Результат последнего шага"
                  style="max-width: 100%"
                />
              </details>
              <p v-if="audit.checkpoint">
                Проверен
                <a
                  :href="
                    stepLink(
                      audit.checkpoint.id,
                      audit.checkpoint.fixture,
                      audit.checkpoint.variant,
                    )
                  "
                  >контрольный кадр шага {{ audit.checkpoint.through }}</a
                >. Действия в HTML не выполнялись.
              </p>
              <p>
                {{ audit.side.toUpperCase() }} · <code>{{ audit.id }}</code> ·
                <template
                  v-if="audit.observedFrame && audit.observedFrame !== audit.id"
                >
                  После действий · <code>{{ audit.observedFrame }}</code> ·
                </template>
                {{
                  audit.violations.length
                    ? "Найдены нарушения axe"
                    : "axe не нашёл нарушений"
                }}
              </p>
              <ul v-if="audit.violations.length">
                <li
                  v-for="{ rule, targets: violations } in audit.violations"
                  :key="rule"
                >
                  <code>{{ rule }}</code>
                  <ul>
                    <li
                      v-for="{ element: selector, detail } in violations"
                      :key="selector"
                    >
                      <code>{{ selector }}</code> · {{ detail }}
                    </li>
                  </ul>
                </li>
              </ul>
            </template>
          </div>
        </section>
      </div>
      <p
        v-for="referenceNode in figmaRefs"
        :key="
          [referenceNode.file, referenceNode.node, referenceNode.revision].join(
            '/',
          )
        "
      >
        <a
          :href="figmaUrl(referenceNode)"
          target="_blank"
          rel="noopener noreferrer"
          >Figma · {{ referenceNode.variant }} · {{ referenceNode.width }} px</a
        >
        ·
        {{
          referenceNode.approval
            ? referenceNode.approval.source +
              " · " +
              referenceNode.approval.owner +
              " · " +
              referenceNode.approval.date
            : "Ожидает подтверждения"
        }}
        <span v-if="referenceNode.checkedOn">
          · Проверено {{ referenceNode.checkedOn }}</span
        >
        <span>{{
          referenceNode.snapshot
            ? " · Есть локальный снимок"
            : " · Только ссылка"
        }}</span>
        <span v-if="referenceNode.exception">
          · {{ referenceNode.exception }}</span
        >
      </p>
      <details
        v-if="hasFixture && !hasRoute"
        :open="appOpen"
        class="catalog-disclosure"
        @toggle="appOpen = ($event.target as HTMLDetailsElement).open"
      >
        <summary>Фрейм приложения · Nuxt</summary>
        <AppFixturePreview
          v-if="appOpen"
          :key="appFrame + profileId"
          :frame-id="appFrame"
          :src="appFixtures[appFrame]"
          :title="item.title"
          v-bind="viewport"
        />
      </details>
      <ComparisonLab
        v-if="frameId(implementation)"
        :key="implementation"
        :sources="comparisonSources"
        :memory-key="
          JSON.stringify([
            implementation,
            selectedFixture,
            revision,
            reference,
            variant,
          ])
        "
        :viewport="viewport"
        :viewports="viewports"
      />
      <CatalogFeedback
        v-if="revision && feedbackBase"
        :host="host"
        :base="feedbackBase"
        :frame="frameId(implementation) ?? implementation"
        :state="(frameId(implementation) ?? implementation).split('/').at(-1)!"
        :revision="revision"
        :device="device"
        :fixture="fixture"
        :default-fixture="item.artifactFixture"
        :mode="compare ? mode : showArtifact ? 'html' : 'vue'"
      />
      <CatalogTokens
        v-if="development && !reference"
        :frame="appFrame || implementation"
        :states="states"
        :vue-source="appFrame ? vueFrame : undefined"
        :html-source="appFrame ? artifactFrame : frame"
        :viewport="viewport"
        @choose="
          (state: CatalogState) =>
            select(state.section, state.item, state.values)
        "
      />
      <details
        v-if="item.vueExamples?.[key]"
        :key="implementation"
        class="catalog-disclosure"
      >
        <summary>Vue-пример состояния</summary>
        <pre><code>{{ item.vueExamples[key] }}</code></pre>
      </details>
      <CatalogCreateState
        v-if="development && !item.primitive && appFrame"
        :key="implementation"
        :frame="appFrame"
      />
      <CatalogPlayground
        v-if="item.primitive"
        :key="item.primitive"
        :primitive="item.primitive"
        :project-root="projectRoot"
        :frame-url="vueFrame"
        :device="device"
        :fixture="selectedFixture"
        :state-key="key"
        :baseline="item.playground?.[key]"
        :artifact="artifact?.startsWith('prototypes/') ? artifact : undefined"
        @device="resolveSize(viewports, $event) && (device = $event)"
        @compare-artifact="compareExperiment"
      />
      <div v-if="development && experiment" ref="experimentHost">
        <ComparisonLab
          :key="experiment[0]!.src + experiment[1]!.src"
          :sources="experiment"
          :memory-key="
            JSON.stringify([
              'experiment',
              implementation,
              selectedFixture,
              revision,
              experiment[0]!.src,
            ])
          "
          :viewport="viewport"
          :viewports="viewports"
          experiment
        />
      </div>
    </section>
  </div>
</template>

<style lang="scss" src="./catalog.scss"></style>
