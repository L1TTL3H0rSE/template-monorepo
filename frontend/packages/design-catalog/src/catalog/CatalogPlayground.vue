<script setup lang="ts">
import {
  computed,
  onScopeDispose,
  reactive,
  ref,
  shallowRef,
  useId,
  watch,
} from "vue";

import {
  matrixAxes,
  playgroundAuthorEvents,
  playgroundBaseline,
  playgroundContract,
  playgroundControls,
  playgroundDemo,
  playgroundModels,
  playgroundSnippet,
  validatePlayground,
  type ComponentContract,
  type Property,
  type Slots,
  type Value,
  type Values,
} from "../playground";
import { previewEventArgs, type PreviewEvent } from "../playgroundBridge";
import {
  experimentKey,
  experimentPrototype,
  localPreset,
  readExperiment,
  rememberExperiment,
  type Experiment,
} from "../playgroundExperiment";
import { playgroundMapping, searchSlot } from "../playgroundMappings";
import PlaygroundMatrix from "./PlaygroundMatrix.vue";
import PlaygroundPreview from "./PlaygroundPreview.vue";

const props = defineProps<{
  primitive: string;
  projectRoot: string;
  frameUrl: string;
  fixture?: string;
  device?: string;
  artifact?: string;
  stateKey?: string;
  baseline?: {
    values?: Record<string, unknown>;
    slots?: Record<string, string>;
    standard?: boolean;
    playgroundInstance?: string;
  };
}>();
const emit = defineEmits<{
  device: [string];
  compareArtifact: [{ artifact: string; preview: string }];
}>();

const controlId = useId();
const canSaveDraft = __DESIGN_DEV__;
const contract = shallowRef<ComponentContract>();
const editedValues = ref<Values>({});
const editedSlots = ref<Slots>({});
const jsonDrafts = ref<Record<string, string>>({});
const collectionDrafts = ref<Record<string, string>>({});
const slotDrafts = ref<Slots>({});
const fieldErrors = ref<Record<string, string>>({});
const loading = ref(false);
const error = ref("");
const notices = ref("");
const copyStatus = ref("");
const showControls = ref(false);
const projection = ref<"form" | "json">("form");
const jsonText = ref("");
const jsonError = ref("");
const jsonDirty = ref(false);
const sharePayload = ref("");
const shareLive = ref(false);
const prototype = ref<string>();
const draftKind = ref<"state" | "variant" | "html" | "link">("state");
const draftTitle = ref("");
const draftSlug = ref("");
const draftArtifact = ref("");
const draftReview = shallowRef<{
  expected: string;
  diff: string;
  payload: Record<string, string>;
}>();
const draftResult = shallowRef<{ path: string; editor?: string }>();
const draftBusy = ref(false);
const revision = ref(0);
const preview = ref<InstanceType<typeof PlaygroundPreview>>();
const events = ref<PreviewEvent[]>([]);
const eventFilter = ref("");
const matrixAxesSelection = ref<string[]>();
const matrixFilters = ref<Values>({});
const liveOnly = reactive(new Set<string>());

const identity = computed(() => {
  const frame = new URL(props.frameUrl, location.href);
  return {
    project: __DESIGN_PROJECT__,
    revision:
      location.pathname.match(/\/rev\/([0-9a-f]{64})\//u)?.[1] ??
      (__DESIGN_DEV__ ? "dev" : "static"),
    frame: frame.searchParams.get("frame") ?? props.stateKey ?? frame.pathname,
    fixture: props.fixture ?? frame.searchParams.get("fixture") ?? undefined,
  };
});
const key = computed(() => experimentKey(identity.value));
const base = computed<{ values: Values; slots: Slots }>(() =>
  contract.value
    ? playgroundBaseline(contract.value, {
        props: props.baseline?.values,
        slots: props.baseline?.slots,
      })
    : { values: {}, slots: {} },
);
const values = computed(() => ({
  ...base.value.values,
  ...editedValues.value,
}));
const slots = computed(() => ({ ...base.value.slots, ...editedSlots.value }));
const controls = computed(() =>
  contract.value ? playgroundControls(contract.value) : [],
);
const cells = computed(() => [
  { id: "Playground", values: values.value, slots: slots.value },
]);
const snippet = computed(() =>
  playgroundSnippet(
    contract.value?.name,
    values.value,
    slots.value,
    contract.value,
  ),
);
const authorEvents = computed(() =>
  contract.value ? playgroundAuthorEvents(contract.value) : [],
);
const matrixContract = computed(() => {
  const current = contract.value;
  return current && props.baseline?.playgroundInstance
    ? { ...current, matrix: { ...current.matrix, mode: "isolated" as const } }
    : current;
});
const invalid = computed(() =>
  Boolean(
    Object.keys(fieldErrors.value).length || jsonError.value || jsonDirty.value,
  ),
);
const visibleEvents = computed(() =>
  events.value.filter(({ name, source }) =>
    (name + " " + source)
      .toLowerCase()
      .includes(eventFilter.value.toLowerCase()),
  ),
);
const matrixNames = computed(
  () =>
    matrixAxesSelection.value ??
    (contract.value?.matrix?.axes ?? ["variant", "size", "color"]).filter(
      (name) =>
        matrixAxes(contract.value).some((property) => property.name === name),
    ),
);

const shareLink = computed(() => {
  const url = new URL(location.href);
  const params = new URLSearchParams(url.hash.slice(1));
  params.set(
    "experiment",
    JSON.stringify(JSON.parse(sharePayload.value || "{}")),
  );
  url.hash = params.toString();
  return url.href;
});

function updateProperty(name: string, value: unknown, fromModel = false) {
  const current = contract.value;
  if (!current) {
    return;
  }
  if (value === undefined) {
    delete editedValues.value[name];
    delete jsonDrafts.value[name];
    delete fieldErrors.value[name];
    liveOnly.delete(name);
    return;
  }
  const next = validatePlayground(current, { [name]: value });
  if (next.errors[name]) {
    fieldErrors.value[name] = next.errors[name];
    return;
  }
  delete fieldErrors.value[name];
  if (Object.is(base.value.values[name], next.values[name])) {
    delete editedValues.value[name];
    liveOnly.delete(name);
  } else {
    editedValues.value[name] = next.values[name]!;
    if (fromModel) {
      liveOnly.add(name);
    }
  }
}

function updateModel(cell: string, name: string, value: unknown) {
  if (
    cell === "Playground" &&
    contract.value &&
    playgroundModels(contract.value).has(name)
  ) {
    updateProperty(name, value, true);
    if (!fieldErrors.value[name]) {
      delete jsonDrafts.value[name];
    }
  }
}

function readValue(event: Event, property: Property) {
  const input = event.target as HTMLInputElement;
  if (property.editor && property.editor.kind !== "token") {
    const value =
      input.value === ""
        ? undefined
        : property.editor.kind === "range"
          ? input.valueAsNumber
          : input.value;
    updateProperty(property.name, value);
    return;
  }
  switch (property.control?.kind) {
    case "boolean":
      updateProperty(property.name, input.checked);
      break;
    case "enum":
      updateProperty(
        property.name,
        input.value === ""
          ? undefined
          : property.control.options[Number(input.value)],
      );
      break;
    case "number":
      updateProperty(
        property.name,
        input.validity.badInput
          ? NaN
          : input.value === ""
            ? undefined
            : input.valueAsNumber,
      );
      break;
    case "string":
      updateProperty(property.name, input.value);
      break;
    default:
      jsonDrafts.value[property.name] = input.value;
      try {
        updateProperty(property.name, JSON.parse(input.value));
      } catch {
        fieldErrors.value[property.name] = "Некорректный JSON.";
      }
  }
  copyStatus.value = "";
}

function updateSlot(name: string, value?: string) {
  if (!contract.value) {
    return;
  }
  const field = `slot:${name}`;
  if (value === undefined) {
    delete fieldErrors.value[field];
    delete slotDrafts.value[name];
    delete editedSlots.value[name];
    return;
  }
  const result = validatePlayground(contract.value, {}, { [name]: value });
  if (result.errors[field]) {
    slotDrafts.value[name] = value;
    fieldErrors.value[field] = result.errors[field];
    return;
  }
  delete fieldErrors.value[field];
  delete slotDrafts.value[name];
  if (value === base.value.slots[name]) {
    delete editedSlots.value[name];
  } else {
    editedSlots.value[name] = value;
  }
}

function collectionEntries(value: Value | undefined): [string, Value][] {
  return value !== null && typeof value === "object"
    ? Object.entries(value)
    : [];
}

function editCollection(
  name: string,
  key: string,
  operation: "add" | "remove" | "up" | "down" | "edit",
  raw = "",
) {
  const collection = values.value[name];
  if (!collection || typeof collection !== "object") {
    return;
  }
  const entries = collectionEntries(collection);
  const index = entries.findIndex(([entry]) => entry === key);
  if (operation === "add") {
    let value: Value;
    try {
      value = JSON.parse(collectionDrafts.value[name] ?? "");
    } catch {
      fieldErrors.value[name] = `${name}: введите JSON для нового элемента.`;
      return;
    }
    let suffix = entries.length;
    while (entries.some(([entry]) => entry === "field" + suffix)) {
      suffix++;
    }
    entries.push(["field" + suffix, value]);
    delete collectionDrafts.value[name];
  } else if (index >= 0) {
    if (operation === "remove") {
      entries.splice(index, 1);
    } else if (operation === "up" || operation === "down") {
      const target = index + (operation === "up" ? -1 : 1);
      if (target >= 0 && target < entries.length) {
        [entries[index], entries[target]] = [entries[target]!, entries[index]!];
      }
    } else {
      try {
        entries[index] = [key, JSON.parse(raw)];
      } catch {
        fieldErrors.value[name] = `${name}.${key}: некорректный JSON.`;
        return;
      }
    }
  }
  delete jsonDrafts.value[name];
  updateProperty(
    name,
    Array.isArray(collection)
      ? entries.map(([, value]) => value)
      : Object.fromEntries(entries),
  );
}

function reset() {
  editedValues.value = {};
  editedSlots.value = {};
  jsonDrafts.value = {};
  collectionDrafts.value = {};
  slotDrafts.value = {};
  fieldErrors.value = {};
  jsonError.value = "";
  jsonDirty.value = false;
  copyStatus.value = "";
  notices.value = "";
  liveOnly.clear();
  if (projection.value === "json") {
    jsonText.value = JSON.stringify(
      { values: values.value, slots: slots.value },
      null,
      2,
    );
  }
}

function toggleProjection() {
  if (projection.value === "form") {
    if (!jsonDirty.value) {
      jsonText.value = JSON.stringify(
        { values: values.value, slots: slots.value },
        null,
        2,
      );
    }
    projection.value = "json";
  } else {
    projection.value = "form";
  }
}

function applyJson() {
  if (!contract.value) {
    return;
  }
  try {
    const input = JSON.parse(jsonText.value);
    const result = validatePlayground(
      contract.value,
      input?.values,
      input?.slots,
    );
    if (Object.keys(result.errors).length) {
      jsonError.value = Object.entries(result.errors)
        .map(([field, reason]) => `${field}: ${reason}`)
        .join(" ");
      return;
    }
    const previousLive = new Set(liveOnly);
    reset();
    for (const [name, value] of Object.entries(result.values)) {
      updateProperty(name, value, previousLive.has(name));
    }
    for (const [name, value] of Object.entries(result.slots)) {
      updateSlot(name, value);
    }
    projection.value = "form";
  } catch {
    jsonError.value = "Некорректный JSON.";
  }
}

function addEvent(event: PreviewEvent) {
  events.value = [
    ...events.value.slice(-99),
    { ...event, args: previewEventArgs(event.args) },
  ];
}

function experiment(includeLive = false): Experiment {
  const sharedValues = Object.fromEntries(
    Object.entries(editedValues.value).filter(
      ([name]) =>
        !(name === "modelValue" && values.value.type === "password") &&
        (includeLive || !liveOnly.has(name)),
    ),
  );
  return {
    ...identity.value,
    version: 1,
    values: sharedValues,
    slots: editedSlots.value,
    device: props.device,
    axes: matrixAxesSelection.value,
    filters: matrixFilters.value,
    liveFields: includeLive
      ? [...liveOnly].filter((name) => Object.hasOwn(sharedValues, name))
      : undefined,
    prototype: prototype.value,
  };
}

function comparePrototype() {
  const artifact = prototype.value;
  if (!artifact || invalid.value) {
    return;
  }
  const url = new URL(props.frameUrl, location.href);
  if (url.origin !== location.origin) {
    return;
  }
  const selected = experiment();
  url.searchParams.set("playground", "1");
  url.searchParams.set("props", JSON.stringify(selected.values));
  url.searchParams.set("slots", JSON.stringify(selected.slots));
  emit("compareArtifact", { artifact, preview: url.href });
}

function restore(raw: string, current: ComponentContract, compare = true) {
  try {
    const next = readExperiment(raw, identity.value, current);
    if (compare) {
      fieldErrors.value = {};
      jsonDrafts.value = {};
      collectionDrafts.value = {};
      slotDrafts.value = {};
      jsonError.value = "";
      jsonDirty.value = false;
    }
    editedValues.value = next.values;
    editedSlots.value = next.slots;
    liveOnly.clear();
    next.liveFields.forEach((name) => liveOnly.add(name));
    matrixAxesSelection.value = next.axes;
    matrixFilters.value = next.filters;
    prototype.value = next.prototype;
    if (next.device) {
      emit("device", next.device);
    }
    const rejected = Object.keys(next.errors);
    if (rejected.length || next.changedRevision) {
      notices.value = [
        next.changedRevision
          ? "Эксперимент создан в другой ревизии. Загружены совместимые параметры."
          : "",
        rejected.length ? `Сброшены параметры: ${rejected.join(", ")}.` : "",
      ]
        .filter(Boolean)
        .join(" ");
    }
    if (compare && next.prototype) {
      comparePrototype();
    }
  } catch (reason) {
    notices.value = reason instanceof Error ? reason.message : String(reason);
  }
}

function showShare() {
  sharePayload.value = JSON.stringify(experiment(shareLive.value), null, 2);
}

function download(content: string, suffix: string) {
  const href = URL.createObjectURL(
    new Blob([content], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = href;
  link.download = `${props.primitive}.${suffix}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

function selectCell(
  cellValues: Values,
  cellSlots: Slots,
  liveFields: string[],
) {
  reset();
  for (const [name, value] of Object.entries(cellValues)) {
    updateProperty(name, value, liveFields.includes(name));
  }
  for (const [name, value] of Object.entries(cellSlots)) {
    updateSlot(name, value);
  }
  showControls.value = true;
}

function demo(property: Property) {
  const initial = base.value.values[property.name];
  updateProperty(property.name, initial ?? playgroundDemo(property));
  notices.value = "Пример сгенерирован. Он не входит в фикстуру.";
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    copyStatus.value = "Скопировано";
  } catch {
    copyStatus.value = "Копирование недоступно в этом браузере.";
  }
}

async function usePreset(save: boolean) {
  const scope = key.value;
  try {
    const raw = await localPreset(
      scope,
      save ? JSON.stringify(experiment(true)) : undefined,
    );
    if (scope !== key.value) {
      return;
    }
    if (!save && raw && contract.value) {
      reset();
      restore(raw, contract.value);
    }
    copyStatus.value = save
      ? "Пресет сохранён на устройстве."
      : raw
        ? "Пресет загружен."
        : "Локальный пресет отсутствует.";
  } catch {
    copyStatus.value = "Хранилище недоступно. Эксперимент можно скачать.";
  }
}

async function importFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  const scope = key.value;
  if (!file) {
    return;
  }
  try {
    if (file.size > 200_000) {
      throw new Error("Эксперимент превышает 200 КБ.");
    }
    const raw = await file.text();
    if (scope === key.value && contract.value) {
      restore(raw, contract.value);
    }
  } catch (reason) {
    notices.value = reason instanceof Error ? reason.message : String(reason);
  }
}

async function saveDraft(confirm = false) {
  const review = draftReview.value;
  const scope = key.value;
  const payload: Record<string, string> =
    confirm && review
      ? review.payload
      : {
          kind: draftKind.value,
          slug: draftSlug.value,
          title: draftTitle.value,
          experiment: JSON.stringify(experiment()),
          ...(draftKind.value === "html"
            ? { render: preview.value?.sampleHtml() ?? "" }
            : {}),
          ...(draftKind.value === "link"
            ? { artifact: draftArtifact.value }
            : {}),
        };
  draftBusy.value = true;
  try {
    const response = await fetch(
      new URL(import.meta.env.BASE_URL + "__design_draft", location.href),
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-opendesign-draft": "1",
        },
        body: JSON.stringify({
          ...payload,
          operation: confirm ? "write" : "prepare",
          ...(confirm && review ? { expected: review.expected } : {}),
        }),
      },
    );
    const data = await response.json();
    if (scope !== key.value) {
      return;
    }
    if (!response.ok) {
      throw new Error(data.error);
    }
    if (confirm) {
      draftReview.value = undefined;
      draftResult.value = data;
      if (payload.kind === "link") {
        prototype.value = experimentPrototype(payload.artifact);
        comparePrototype();
      }
      copyStatus.value = "Черновик сохранён.";
    } else {
      draftReview.value = { ...data, payload };
    }
  } catch (reason) {
    if (scope === key.value) {
      notices.value = reason instanceof Error ? reason.message : String(reason);
    }
  } finally {
    draftBusy.value = false;
  }
}

const hot = import.meta.hot;
if (hot) {
  const refresh = () => revision.value++;
  hot.on("design:system-updated", refresh);
  onScopeDispose(() => hot.off("design:system-updated", refresh));
}

watch(
  [key, () => props.primitive, revision],
  async ([scope, primitive], [previousKey, previousPrimitive], onCleanup) => {
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    const changed = scope !== previousKey || primitive !== previousPrimitive;
    loading.value = changed;
    error.value = "";
    if (changed) {
      contract.value = undefined;
      reset();
      events.value = [];
      sharePayload.value = "";
      shareLive.value = false;
      prototype.value = undefined;
      draftReview.value = undefined;
      draftResult.value = undefined;
      draftArtifact.value = props.artifact ?? "";
      matrixAxesSelection.value = undefined;
      matrixFilters.value = {};
    }
    try {
      const next = await playgroundContract(
        new URL(
          props.projectRoot + "design-system/catalog.json",
          location.href,
        ),
        primitive,
        controller.signal,
      );
      if (controller.signal.aborted) {
        return;
      }
      if (!next) {
        error.value = "Описание компонента не найдено.";
        return;
      }
      const shared =
        changed &&
        new URLSearchParams(location.hash.slice(1)).get("experiment");
      const draft = changed
        ? shared || rememberExperiment(scope)
        : JSON.stringify(experiment(true));
      contract.value = next;
      if (draft) {
        restore(draft, next, changed);
      }
      if (shared) {
        showControls.value = true;
      }
    } catch {
      if (!controller.signal.aborted) {
        error.value = "Не удалось загрузить параметры компонента.";
      }
    } finally {
      if (!controller.signal.aborted) {
        loading.value = false;
      }
    }
  },
  { immediate: true },
);

watch(
  [editedValues, editedSlots, matrixAxesSelection, matrixFilters, liveOnly],
  () => {
    if (contract.value && !loading.value) {
      rememberExperiment(key.value, JSON.stringify(experiment(true)));
    }
  },
  { deep: true },
);
</script>

<template>
  <div class="playground">
    <p v-if="loading" role="status">Загружаем параметры…</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <template v-if="contract">
      <details
        class="catalog-disclosure"
        :open="showControls"
        @toggle="showControls = ($event.target as HTMLDetailsElement).open"
      >
        <summary>Параметры и код</summary>
        <div v-if="showControls" class="playground__body">
          <p v-if="baseline?.playgroundInstance">
            Экземпляр авторского фрейма {{ baseline.playgroundInstance }}
          </p>
          <p v-else-if="!baseline?.standard">Общая песочница компонента</p>
          <p>
            Параметры Vue-примера хранятся во вкладке. Для именованного
            состояния сохраните черновик в проект.
          </p>
          <div class="playground__actions">
            <button
              type="button"
              :disabled="
                Boolean(Object.keys(fieldErrors).length) &&
                projection === 'form'
              "
              @click="toggleProjection"
            >
              {{
                projection === "form"
                  ? "Редактировать JSON"
                  : "Вернуться к полям"
              }}
            </button>
            <button type="button" @click="reset">Сбросить параметры</button>
            <button type="button" @click="preview?.restart()">
              Перезапустить пример
            </button>
          </div>
          <div v-if="projection === 'json'" class="playground__control">
            <label :for="`${controlId}-json`">Параметры и слоты JSON</label>
            <textarea
              :id="`${controlId}-json`"
              v-model="jsonText"
              rows="8"
              @input="
                jsonError = '';
                jsonDirty = true;
              "
            />
            <p v-if="jsonError" role="alert">{{ jsonError }}</p>
            <button type="button" @click="applyJson">Применить JSON</button>
          </div>
          <div v-else class="playground__controls">
            <div
              v-for="property in controls"
              :key="property.name"
              class="playground__control"
            >
              <label :for="`${controlId}-${property.name}`">{{
                property.name
              }}</label>
              <select
                v-if="property.control?.kind === 'enum'"
                :id="`${controlId}-${property.name}`"
                :value="
                  values[property.name] === undefined
                    ? ''
                    : property.control.options.indexOf(
                        values[property.name] as string | number,
                      )
                "
                @change="readValue($event, property)"
              >
                <option value="">По умолчанию</option>
                <option
                  v-for="(option, index) in property.control.options"
                  :key="option"
                  :value="index"
                >
                  {{
                    playgroundMapping(contract.bindings, property.name, option)
                      ?.label ?? option
                  }}
                </option>
              </select>
              <input
                v-else-if="property.control?.kind === 'boolean'"
                :id="`${controlId}-${property.name}`"
                :checked="values[property.name] === true"
                type="checkbox"
                @change="readValue($event, property)"
              />
              <input
                v-else-if="property.editor && property.editor.kind !== 'token'"
                :id="`${controlId}-${property.name}`"
                :type="property.editor.kind"
                :value="String(values[property.name] ?? '')"
                :min="
                  property.editor.kind === 'range'
                    ? property.editor.minimum
                    : undefined
                "
                :max="
                  property.editor.kind === 'range'
                    ? property.editor.maximum
                    : undefined
                "
                :step="
                  property.editor.kind === 'range'
                    ? property.editor.step
                    : undefined
                "
                :aria-invalid="Boolean(fieldErrors[property.name])"
                @input="readValue($event, property)"
              />
              <input
                v-else-if="
                  property.control?.kind === 'number' ||
                  property.control?.kind === 'string'
                "
                :id="`${controlId}-${property.name}`"
                :value="String(values[property.name] ?? '')"
                :type="property.control.kind === 'number' ? 'number' : 'text'"
                :aria-invalid="Boolean(fieldErrors[property.name])"
                @input="readValue($event, property)"
              />
              <textarea
                v-else
                :id="`${controlId}-${property.name}`"
                :value="
                  jsonDrafts[property.name] ??
                  JSON.stringify(values[property.name], null, 2)
                "
                :aria-invalid="Boolean(fieldErrors[property.name])"
                @input="readValue($event, property)"
              />
              <details
                v-if="
                  values[property.name] !== null &&
                  typeof values[property.name] === 'object'
                "
              >
                <summary>Редактировать элементы {{ property.name }}</summary>
                <div
                  v-for="([entry, value], index) in collectionEntries(
                    values[property.name],
                  )"
                  :key="entry"
                  class="playground__actions"
                >
                  <label>
                    {{ entry }}
                    <input
                      :value="JSON.stringify(value)"
                      @change="
                        editCollection(
                          property.name,
                          entry,
                          'edit',
                          ($event.target as HTMLInputElement).value,
                        )
                      "
                    />
                  </label>
                  <template v-if="Array.isArray(values[property.name])">
                    <button
                      type="button"
                      :disabled="index === 0"
                      @click="editCollection(property.name, entry, 'up')"
                    >
                      Выше
                    </button>
                    <button
                      type="button"
                      :disabled="
                        index ===
                        collectionEntries(values[property.name]).length - 1
                      "
                      @click="editCollection(property.name, entry, 'down')"
                    >
                      Ниже
                    </button>
                  </template>
                  <button
                    type="button"
                    @click="editCollection(property.name, entry, 'remove')"
                  >
                    Удалить {{ entry }}
                  </button>
                </div>
                <label>
                  Новый элемент JSON
                  <input v-model="collectionDrafts[property.name]" />
                </label>
                <button
                  type="button"
                  @click="editCollection(property.name, '', 'add')"
                >
                  Добавить элемент
                </button>
              </details>
              <p v-if="fieldErrors[property.name]" role="alert">
                {{ fieldErrors[property.name] }}
              </p>
              <button
                v-if="
                  property.name in editedValues || fieldErrors[property.name]
                "
                type="button"
                @click="updateProperty(property.name, undefined)"
              >
                Сбросить {{ property.name }}
              </button>
              <button
                v-if="!property.control || property.control.kind === 'json'"
                type="button"
                @click="demo(property)"
              >
                Сгенерировать пример
              </button>
            </div>
            <div
              v-for="slot in contract.slots"
              :key="slot.name"
              class="playground__control"
            >
              <label
                :for="`${controlId}-slot-${slot.name}`"
                :title="slot.description"
                >Слот {{ slot.name }}</label
              >
              <input
                :id="`${controlId}-slot-${slot.name}`"
                :value="slotDrafts[slot.name] ?? slots[slot.name] ?? ''"
                type="text"
                @input="
                  updateSlot(
                    slot.name,
                    ($event.target as HTMLInputElement).value,
                  )
                "
              />
              <button
                v-if="contract.bindings?.slots?.[slot.name] === 'search'"
                type="button"
                @click="updateSlot(slot.name, searchSlot)"
              >
                Вставить иконку поиска
              </button>
              <p v-if="fieldErrors[`slot:${slot.name}`]" role="alert">
                {{ fieldErrors[`slot:${slot.name}`] }}
              </p>
              <button
                v-if="
                  slot.name in editedSlots || fieldErrors[`slot:${slot.name}`]
                "
                type="button"
                @click="updateSlot(slot.name)"
              >
                Сбросить слот {{ slot.name }}
              </button>
            </div>
          </div>
          <PlaygroundPreview
            ref="preview"
            :frame-url="frameUrl"
            :cells="cells"
            :title="`Предпросмотр параметров: ${contract.name}`"
            @model="updateModel"
            @evidence="addEvent"
          />
          <div class="playground__actions">
            <button
              type="button"
              :disabled="invalid || projection === 'json'"
              @click="copyText(snippet)"
            >
              Скопировать Vue
            </button>
            <button
              type="button"
              :disabled="invalid || projection === 'json'"
              @click="showShare"
            >
              Поделиться вариантом
            </button>
            <button
              type="button"
              :disabled="invalid || projection === 'json'"
              @click="usePreset(true)"
            >
              Сохранить локальный пресет
            </button>
            <button type="button" @click="usePreset(false)">
              Открыть локальный пресет
            </button>
            <label
              >Импорт JSON
              <input
                type="file"
                accept=".json,application/json"
                @change="importFile"
            /></label>
            <span role="status">{{ copyStatus }}</span>
          </div>
          <p v-if="notices" role="status">{{ notices }}</p>
          <div v-if="sharePayload" class="playground__control">
            <label>
              <input v-model="shareLive" type="checkbox" @change="showShare" />
              Включить демонстрационные изменения из превью
            </label>
            <pre><code>{{ sharePayload }}</code></pre>
            <div class="playground__actions">
              <button
                type="button"
                :disabled="shareLink.length > 2000 || invalid"
                @click="copyText(shareLink)"
              >
                Скопировать ссылку
              </button>
              <button
                type="button"
                :disabled="invalid"
                @click="copyText(sharePayload)"
              >
                Скопировать JSON
              </button>
              <button
                type="button"
                :disabled="invalid"
                @click="download(sharePayload, 'experiment')"
              >
                Скачать JSON
              </button>
            </div>
          </div>
          <button
            v-if="prototype"
            type="button"
            :disabled="invalid"
            @click="comparePrototype"
          >
            Сравнить эксперимент с HTML
          </button>
          <details v-if="canSaveDraft" class="catalog-disclosure">
            <summary>Сохранить в проект</summary>
            <div class="playground__body">
              <div class="playground__actions">
                <label
                  >Формат
                  <select v-model="draftKind">
                    <option value="state">Именованное состояние</option>
                    <option value="variant">Командный вариант JSON</option>
                    <option value="html">HTML-черновик</option>
                    <option value="link">Привязка существующего HTML</option>
                  </select>
                </label>
                <label>ID <input v-model="draftSlug" /></label>
                <label>Название <input v-model="draftTitle" /></label>
                <label v-if="draftKind === 'link'">
                  Путь HTML
                  <input
                    v-model="draftArtifact"
                    placeholder="prototypes/пример/index.html"
                  />
                </label>
                <button
                  type="button"
                  :disabled="invalid || draftBusy"
                  @click="saveDraft()"
                >
                  Подготовить diff
                </button>
              </div>
              <template v-if="draftReview">
                <pre><code>{{ draftReview.diff }}</code></pre>
                <button
                  type="button"
                  @click="
                    download(
                      JSON.stringify({
                        ...draftReview.payload,
                        operation: 'write',
                        expected: draftReview.expected,
                      }),
                      'draft',
                    )
                  "
                >
                  Скачать черновик для CLI
                </button>
                <code
                  >node packages/design-catalog/src/playgroundDraftCli.mts --app
                  {{ identity.project }} --file &lt;файл-черновика&gt;
                  --write</code
                >
                <button
                  type="button"
                  :disabled="draftBusy || invalid || projection === 'json'"
                  @click="saveDraft(true)"
                >
                  Записать этот черновик
                </button>
              </template>
              <p v-if="draftResult" role="status">
                Создан {{ draftResult.path }}
                <a
                  v-if="draftResult.editor"
                  :href="draftResult.editor"
                  target="_blank"
                  rel="noopener noreferrer"
                  >Открыть в OpenDesign</a
                >
              </p>
            </div>
          </details>
          <p v-if="authorEvents.length">
            Чтобы воспроизвести поведение исходного примера, подключите его
            обработчики событий {{ authorEvents.join(", ") }}.
          </p>
          <pre><code>{{ snippet }}</code></pre>
          <details class="catalog-disclosure">
            <summary>Журнал событий ({{ events.length }})</summary>
            <div class="playground__actions">
              <label
                >Фильтр событий <input v-model="eventFilter" type="search"
              /></label>
              <button type="button" @click="events = []">
                Очистить журнал
              </button>
              <button
                type="button"
                :disabled="!visibleEvents.length"
                @click="copyText(JSON.stringify(visibleEvents, null, 2))"
              >
                Скопировать показанные события
              </button>
            </div>
            <ol>
              <li v-for="(event, index) in visibleEvents" :key="index">
                <time :datetime="new Date(event.time).toISOString()">{{
                  new Date(event.time).toLocaleTimeString()
                }}</time>
                {{ event.source }} · {{ event.name }}
                <code>{{ JSON.stringify(event.args) }}</code>
              </li>
            </ol>
          </details>
        </div>
      </details>
      <PlaygroundMatrix
        v-if="matrixContract && matrixAxes(matrixContract).length"
        :key="key"
        :contract="matrixContract"
        :frame-url="frameUrl"
        :values="values"
        :slots="slots"
        :live-fields="[...liveOnly]"
        :axes="matrixNames"
        :filters="matrixFilters"
        @axes="matrixAxesSelection = $event"
        @filters="matrixFilters = $event"
        @cell="selectCell"
        @evidence="addEvent"
      />
    </template>
  </div>
</template>
<style lang="scss" scoped>
.playground {
  display: grid;
  gap: var(--space-control);

  margin-block-start: var(--space-control);

  &__body,
  &__matrix {
    display: grid;
    gap: var(--space-toolbar);
    margin-block-start: var(--space-toolbar);
  }

  &__controls {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(13rem, 100%), 1fr));
    gap: var(--space-toolbar);
  }

  &__control {
    display: grid;
    gap: var(--space-tight);
    align-content: start;
    min-inline-size: 0;
  }

  &__controls input:not([type="checkbox"]),
  &__controls select {
    min-inline-size: 0;
    inline-size: 100%;
  }

  iframe {
    inline-size: 100%;
    min-block-size: 14rem;
    border: 1px solid var(--line);
    border-radius: var(--panel-radius);
    background: var(--surface);
  }

  & &__matrix-frame {
    block-size: min(60vh, 36rem);
    margin-block-start: var(--space-toolbar);
  }

  &__matrix iframe {
    display: block;
    block-size: 18rem;
  }

  figure {
    margin: 0;
  }

  figcaption,
  figure p {
    margin: 0 0 var(--space-tight);
    font-size: var(--caption-size);
  }

  &__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-control);
  }
}
</style>
