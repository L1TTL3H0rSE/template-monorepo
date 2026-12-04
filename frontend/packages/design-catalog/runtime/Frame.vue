<script setup lang="ts">
import { registry, shell, primitives } from "virtual:design-project";
import { computed, defineAsyncComponent, h, onErrorCaptured, ref } from "vue";

import { playgroundValues } from "../src/playground";

const query = new URLSearchParams(location.search);
const id = query.get("frame") ?? "";
const state = id.split("/").at(-1)!;
const fixture = query.get("fixture") ?? undefined;
const entry = registry.frames.get(id);
const error = ref("");

onErrorCaptured((reason) => {
  error.value = String(reason);
  return false;
});

const playground = computed(() => {
  const primitive = entry?.descriptor.primitive;
  if (query.get("playground") !== "1" || !primitive) {
    return;
  }
  const load = Object.entries(primitives).find(([path]) =>
    path.endsWith("/" + primitive + ".vue"),
  )?.[1];
  if (!load) {
    return;
  }
  const component = defineAsyncComponent(load);
  let values, slotValues;
  try {
    values = playgroundValues(query.get("props"));
    slotValues = playgroundValues(query.get("slots"));
  } catch {
    return () => h("p", { role: "alert" }, "Некорректные параметры фрейма");
  }
  const props = ref(values);
  const slots = Object.fromEntries(
    Object.entries(slotValues).map(([name, value]) => [
      name,
      () => String(value),
    ]),
  );
  return () =>
    h(
      component,
      {
        ...props.value,
        "onUpdate:modelValue": (value: string) =>
          (props.value.modelValue = value),
        "onUpdate:open": (value: boolean) => (props.value.open = value),
      },
      slots,
    );
});
</script>
<template>
  <main v-if="!entry || error" role="alert">
    <h1>Фрейм недоступен</h1>
    <p>{{ error || id }}</p>
    <a href="./index.html">Открыть каталог</a>
  </main>
  <main v-else-if="playground" class="sample">
    <component :is="playground" />
  </main>
  <component :is="shell" v-else-if="entry.descriptor.activeRoute"
    ><component
      :is="entry.component"
      :key="id"
      :state="state"
      :fixture="fixture"
  /></component>
  <component
    :is="entry.component"
    v-else-if="entry.descriptor.section === 'screens'"
    :state="state"
    :fixture="fixture"
  />
  <main v-else class="sample">
    <component :is="entry.component" :state="state" :fixture="fixture" />
  </main>
</template>
<style>
.sample {
  padding: var(--spacing-07);
}
.samples {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-05);
}
.field-samples {
  display: grid;
  gap: var(--spacing-04);
  max-width: 320px;
}
</style>
