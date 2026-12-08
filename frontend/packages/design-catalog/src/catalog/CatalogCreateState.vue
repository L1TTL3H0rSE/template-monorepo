<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref, shallowRef } from "vue";

import { fetchAppContract, missingAppProps } from "../appContractRequest";
import { playgroundBaseline, type ComponentContract } from "../playground";

const props = defineProps<{ frame: string }>();
const base = new URL(import.meta.env.BASE_URL, location.href);
const controller = new AbortController();
const contract = shallowRef<ComponentContract>();
const slug = ref("");
const title = ref("");
const artifact = ref("");
const values = ref("{}");
const error = ref("");
const saved = ref("");
const working = ref(false);
const previous = shallowRef<{
  input: string;
  expected: string;
  diff: string;
}>();

const identity = computed(() =>
  JSON.stringify([slug.value, title.value, artifact.value, values.value]),
);
const prepared = computed(() =>
  previous.value?.input === identity.value ? previous.value : undefined,
);
const missing = computed(() =>
  contract.value
    ? missingAppProps(contract.value, playgroundBaseline(contract.value).values)
    : [],
);

async function submit(operation: "prepare" | "write") {
  error.value = "";
  saved.value = "";
  working.value = true;
  const input = identity.value;
  try {
    const response = await fetch(new URL("__design_draft", base), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-opendesign-draft": "1",
      },
      signal: controller.signal,
      body: JSON.stringify({
        operation,
        kind: "state",
        slug: slug.value,
        title: title.value,
        artifact: artifact.value || undefined,
        expected: prepared.value?.expected,
        experiment: JSON.stringify({
          version: 1,
          project: __DESIGN_PROJECT__,
          revision: "dev",
          frame: props.frame,
          values: JSON.parse(values.value),
          slots: {},
        }),
      }),
    });
    const result = (await response.json()) as {
      expected?: string;
      diff?: string;
      frame?: string;
      error?: string;
    };
    if (!response.ok) {
      throw new Error(result.error ?? "Не удалось создать состояние.");
    }
    if (operation === "prepare" && result.expected && result.diff) {
      previous.value = {
        ...result,
        input,
        expected: result.expected,
        diff: result.diff,
      };
    } else if (result.frame) {
      saved.value = "#" + new URLSearchParams({ frame: result.frame });
      location.hash = saved.value;
    }
  } catch (reason) {
    if (!controller.signal.aborted) {
      error.value = reason instanceof Error ? reason.message : String(reason);
    }
  } finally {
    working.value = false;
  }
}

onMounted(async () => {
  try {
    const metadata = await fetchAppContract(
      base.href,
      props.frame,
      controller.signal,
    );
    if (metadata) {
      contract.value = metadata;
      values.value = JSON.stringify(
        playgroundBaseline(metadata).values,
        null,
        2,
      );
    }
  } catch (reason) {
    if (!controller.signal.aborted) {
      error.value = String(reason);
    }
  }
});
onScopeDispose(() => controller.abort());
</script>

<template>
  <details v-if="contract || error" class="catalog-disclosure">
    <summary>Создать состояние</summary>
    <p v-if="error" role="alert">{{ error }}</p>
    <form v-if="contract" @submit.prevent="submit('prepare')">
      <label>Название <input v-model="title" required maxlength="200" /></label>
      <label
        >ID
        <input
          v-model="slug"
          required
          pattern="[a-z][a-z0-9]*(?:-[a-z0-9]+)*"
          maxlength="64"
      /></label>
      <p v-if="missing.length">
        Обязательные свойства · {{ missing.join(", ") }}
      </p>
      <label
        >Параметры Vue в JSON <textarea v-model="values" rows="6" required />
      </label>
      <label
        >HTML-пара
        <input v-model="artifact" placeholder="prototypes/…/index.html"
      /></label>
      <button type="submit" :disabled="working">Показать изменения</button>
      <template v-if="prepared">
        <pre><code>{{ prepared.diff }}</code></pre>
        <button type="button" :disabled="working" @click="submit('write')">
          Сохранить состояние
        </button>
      </template>
      <a v-if="saved" :href="saved">Открыть новое состояние</a>
    </form>
  </details>
</template>
