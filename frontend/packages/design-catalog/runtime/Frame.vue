<script setup lang="ts">
import { registry, shell, primitives } from "virtual:design-project";
import {
  computed,
  defineAsyncComponent,
  h,
  onErrorCaptured,
  ref,
  type Component,
} from "vue";

import {
  matrixVariants,
  playgroundContract,
  playgroundValues,
  sharedMatrixPrimitives,
  type Values,
} from "../src/playground";

const query = new URLSearchParams(location.search);
const id = query.get("frame") ?? "";
const state = id.split("/").at(-1)!;
const fixture = query.get("fixture") ?? undefined;
const entry = registry.frames.get(id);
const error = ref("");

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
  if (query.get("matrix") === "1" && sharedMatrixPrimitives.has(primitive)) {
    return defineAsyncComponent(async () => {
      const contract = await playgroundContract(
        new URL(
          __DESIGN_DEV__
            ? import.meta.env.BASE_URL + "__design__/design-system/catalog.json"
            : "../design-system/catalog.json",
          location.href,
        ),
        primitive,
      );
      if (!contract) {
        throw new Error("Описание компонента не найдено.");
      }
      const rows = matrixVariants(contract).map(
        ({ label, combination, exclusion }) =>
          h("figure", { key: label }, [
            h("figcaption", label),
            exclusion
              ? h("p", exclusion)
              : h(
                  preview(component, { ...values, ...combination }, slotValues),
                ),
          ]),
      );
      return () => h("div", { class: "variant-matrix" }, rows);
    });
  }
  return preview(component, values, slotValues);
});

function preview(component: Component, values: Values, slotValues: Values) {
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
}

onErrorCaptured((reason) => {
  error.value = String(reason);
  return false;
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
.variant-matrix {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(13rem, 100%), 1fr));
  gap: var(--spacing-05);
}
.variant-matrix figure {
  min-inline-size: 0;
  margin: 0;
  padding: var(--spacing-04);
  border: 1px solid var(--divider-default-color);
  border-radius: var(--radius-medium);
}
.variant-matrix figcaption,
.variant-matrix p {
  margin: 0 0 var(--spacing-03);
  font-size: var(--type-p-s-font-size);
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
