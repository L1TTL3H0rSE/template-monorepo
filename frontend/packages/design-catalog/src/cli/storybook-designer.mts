import { json } from "./scaffold.mts";
import type { Story } from "./storybook-source.mts";

type Primitive = string | number | boolean;

function primitive(value: unknown): value is Primitive {
  return (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  );
}

export function scriptJson(value: unknown) {
  return json(value).trim().replaceAll("<", "\\u003c");
}

export function designerExample(story: Story, imported: string) {
  if (
    !story.dependencies.some((file) =>
      /(?:^|\/)\.storybook\/pilot\/args(?:\.[cm]?[jt]s)?$/u.test(file),
    ) ||
    !story.notes.includes("decorators: [pilotArgs]")
  ) {
    return;
  }
  const initial = story.args ?? {};
  const mappings = Object.fromEntries(
    Object.keys(initial).map((key) => {
      const definition = story.argTypes?.[key];
      const type =
        definition &&
        typeof definition === "object" &&
        !Array.isArray(definition)
          ? definition
          : {};
      return [
        key,
        type.mapping &&
        typeof type.mapping === "object" &&
        !Array.isArray(type.mapping)
          ? type.mapping
          : {},
      ];
    }),
  );
  const controls = Object.entries(initial).flatMap(([key, value]) => {
    if (!primitive(value)) {
      return [];
    }
    const definition = story.argTypes?.[key];
    const type =
      definition && typeof definition === "object" && !Array.isArray(definition)
        ? definition
        : {};
    if (type.control === false) {
      return [];
    }
    return [
      {
        key,
        label: typeof type.name === "string" ? type.name : key,
        options: Array.isArray(type.options)
          ? type.options.filter(primitive)
          : [],
        kind: typeof value,
      },
    ];
  });
  return `<script setup lang="ts">
import { computed, ref } from "vue";
import Example from ${scriptJson(imported)};

const story = ${scriptJson(story.storyId)};
const initial: Record<string, unknown> = ${scriptJson(initial)};
const mappings: Record<string, Record<string, unknown>> = ${scriptJson(mappings)};
const controls: {key:string; label:string; kind:string; options:(string|number|boolean)[]}[] = ${scriptJson(controls)};
const settings = ref({ ...initial });
const step = ref(0);
const share = computed(() => {
  const url = new URL(location.href);
  url.searchParams.delete("designer");
  const args = Object.fromEntries(controls.map(({key}) => [key, settings.value[key]]));
  url.searchParams.set("storybook-example", JSON.stringify({ story, args }));
  return url.href;
});
const args = computed(() => Object.fromEntries(Object.entries(settings.value).map(([key, value]) => [
  key, typeof value === "string" && Object.hasOwn(mappings[key] ?? {}, value) ? mappings[key]![value] : value,
])));

function reset() {
  settings.value = {...initial};
  step.value++;
  const url = new URL(location.href);
  url.searchParams.delete("storybook-example");
  url.searchParams.delete("designer");
  history.replaceState(null, "", url);
}

const params = new URLSearchParams(location.search);
const modern = params.get("storybook-example");
const saved = modern ?? params.get("designer");
if (saved && saved.length <= 12000) {
  try {
    const raw = modern ? saved : new TextDecoder().decode(Uint8Array.from(
      atob(saved.replaceAll("-", "+").replaceAll("_", "/")),
      (char) => char.charCodeAt(0),
    ));
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" &&
      (modern ? "story" in parsed && parsed.story === story :
        "version" in parsed && parsed.version === 1 && "storyId" in parsed && parsed.storyId === story) &&
      "args" in parsed && parsed.args && typeof parsed.args === "object" && !Array.isArray(parsed.args)) {
      const restored = parsed.args as Record<string, unknown>;
      for (const {key, kind, options} of controls) {
        const value = Object.hasOwn(restored, key) ? restored[key] : undefined;
        if (typeof value === kind && (options.length ? (options as unknown[]).includes(value) :
          typeof value === "number" ? Number.isFinite(value) : typeof value !== "string" || value.length <= 500)) {
          settings.value[key] = value;
        }
      }
    }
  } catch (error) {
    console.warn("Не удалось восстановить параметры примера Storybook.", error);
  }
}
</script>
<template>
  <fieldset>
    <legend>Параметры примера</legend>
    <label v-for="control in controls" :key="control.key">
      {{ control.label }}
      <select v-if="control.options.length" v-model="settings[control.key]" :aria-label="control.label">
        <option v-for="option in control.options" :key="String(option)" :value="option">{{ option }}</option>
      </select>
      <input v-else-if="control.kind === 'boolean'" v-model="settings[control.key]" :aria-label="control.label" type="checkbox">
      <input v-else-if="control.kind === 'number'" v-model.number="settings[control.key]" :aria-label="control.label" type="number">
      <input v-else v-model="settings[control.key]" :aria-label="control.label" maxlength="500">
    </label>
    <a :href="share">Ссылка на пример</a>
  </fieldset>
  <Example :key="step" v-bind="args" @reset="reset" />
</template>
`;
}
