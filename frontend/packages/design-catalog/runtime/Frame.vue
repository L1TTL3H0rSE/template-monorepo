<script setup lang="ts">
import { registry, shell, primitives } from "virtual:design-project";
import {
  computed,
  defineAsyncComponent,
  h,
  nextTick,
  onErrorCaptured,
  onScopeDispose,
  ref,
  shallowRef,
} from "vue";

import { fetchAppContract, missingAppProps } from "../src/appContractRequest";
import {
  kebab,
  matrixVariants,
  playgroundBaseline,
  playgroundContract,
  playgroundModels,
  validatePlayground,
  type ComponentContract,
  type Values,
} from "../src/playground";
import {
  previewEventArgs,
  previewMessage,
  type PreviewCell,
} from "../src/playgroundBridge";
import {
  playgroundMapping,
  playgroundSlotIcon,
  type PlaygroundBindings,
} from "../src/playgroundMappings";

const query = new URLSearchParams(location.search);
const id = query.get("frame") ?? "";
const state = id.split("/").at(-1)!;
const fixture = query.get("fixture") ?? undefined;
const entry = registry.frames.get(id);
const error = ref("");

const primitive = entry?.descriptor.primitive;
const authorInstance =
  entry?.state?.renderer === "author"
    ? entry.state.playgroundInstance
    : undefined;
const channel = query.get("channel");
const load =
  primitive &&
  Object.entries(primitives).find(([path]) =>
    path.endsWith("/" + primitive + ".vue"),
  )?.[1];
const contractUrl = new URL(
  __DESIGN_DEV__
    ? import.meta.env.BASE_URL + "__design__/design-system/catalog.json"
    : "../design-system/catalog.json",
  location.href,
);
const controller = new AbortController();
const cells = shallowRef<PreviewCell[]>([]);
const activeContract = shallowRef<ComponentContract>();
const standardContract = shallowRef<ComponentContract>();
const demoFailures = new WeakSet<Error>();
let generation = 0;
const render = document.getElementById("frame")!.dataset;
const capture = query.get("capture") ?? performance.timeOrigin;

function initializing() {
  render.designSelection = JSON.stringify([capture, id, fixture ?? ""]);
  render.designRender = "initializing";
}
initializing();

function send(message: Record<string, unknown>) {
  if (channel && window.parent !== window) {
    window.parent.postMessage(
      { ...message, channel, generation },
      location.origin,
    );
  }
}

function receive(event: MessageEvent<unknown>) {
  if (event.source !== window.parent || event.origin !== location.origin) {
    return;
  }
  const message = previewMessage(event.data, channel);
  if (
    !message ||
    message.type !== "values" ||
    typeof message.generation !== "number" ||
    message.generation <= generation ||
    !Array.isArray(message.cells) ||
    message.cells.length > 100
  ) {
    return;
  }
  const contract = activeContract.value;
  if (!contract) {
    return;
  }
  const next: PreviewCell[] = [];
  for (const cell of message.cells) {
    if (
      !cell ||
      typeof cell.id !== "string" ||
      next.some(({ id }) => cell.id === id)
    ) {
      return;
    }
    const result = validatePlayground(contract, cell.values, cell.slots);
    if (Object.keys(result.errors).length) {
      return;
    }
    next.push({ id: cell.id, values: result.values, slots: result.slots });
  }
  generation = message.generation;
  cells.value = next;
}

function mappedProps(
  mappings: PlaygroundBindings | undefined,
  values: Record<string, unknown>,
  cell?: string,
) {
  const resolved: Record<string, unknown> = { ...values };
  for (const [name, value] of Object.entries(values)) {
    const mapping = playgroundMapping(mappings, name, value);
    if (!mapping) {
      continue;
    }
    const mapped = mapping.create();
    if (
      mapping.kind !== "action" ||
      typeof mapped !== "function" ||
      cell === undefined
    ) {
      resolved[name] = mapped;
      continue;
    }
    resolved[name] = async (...args: unknown[]) => {
      send({ type: "event", cell, name, args: previewEventArgs(args) });
      try {
        const result: unknown = await mapped(...args);
        send({
          type: "event",
          cell,
          name: name + " · результат",
          args: previewEventArgs([result]),
        });
        return result;
      } catch (reason) {
        const failure =
          reason instanceof Error ? reason : new Error(String(reason));
        demoFailures.add(failure);
        send({
          type: "event",
          cell,
          name: name + " · ошибка",
          args: previewEventArgs([failure.message]),
        });
        throw failure;
      }
    };
  }
  return resolved;
}

function loadStandardContract() {
  if (primitive) {
    return playgroundContract(contractUrl, primitive, controller.signal);
  }
  if (__DESIGN_DEV__) {
    return fetchAppContract(
      new URL(import.meta.env.BASE_URL, location.href).href,
      id,
      controller.signal,
    );
  }
}

async function rendered() {
  await nextTick();
  if (!controller.signal.aborted) {
    render.designRender = !entry || error.value ? "failed" : "ready";
  }
}

const standard =
  entry?.standard &&
  defineAsyncComponent(async () => {
    const stateValues = { ...entry.defaults, ...entry.state?.props };
    const stateSlots = entry.state?.slots ?? {};
    const gallery = entry.state?.gallery;
    standardContract.value = await loadStandardContract();
    if (primitive && !standardContract.value) {
      throw new Error("Описание компонента не найдено.");
    }
    const overrides = ref<Record<string, Values>>({});
    const baseline = computed(() => {
      const current = standardContract.value;
      return current
        ? playgroundBaseline(current, { props: stateValues, slots: stateSlots })
        : { values: stateValues, slots: stateSlots };
    });
    const samples = computed(() => {
      const options =
        standardContract.value?.props.find(({ name }) => name === gallery?.prop)
          ?.control?.options ?? [];
      if (!gallery || !standardContract.value) {
        return [{ key: "", values: baseline.value.values }];
      }
      const order = new Set(
        gallery.order?.filter((value) => options.includes(value)),
      );
      options.forEach((value) => order.add(value));
      return [...order]
        .filter((value) => !gallery.exclude?.includes(value))
        .map((value) => ({
          key: JSON.stringify(value),
          values: {
            ...baseline.value.values,
            [gallery.prop]: value,
            ...(gallery.labelProp
              ? { [gallery.labelProp]: String(value) }
              : {}),
          },
        }));
    });

    function renderSample({ key, values }: (typeof samples.value)[number]) {
      const contract = standardContract.value;
      const models = contract && playgroundModels(contract);
      const effective = contract
        ? validatePlayground(contract, overrides.value[key] ?? {}).values
        : {};
      const listeners = Object.fromEntries(
        [...(models?.values() ?? [])].map((property) => [
          "onUpdate:" + property.name,
          (value: unknown) => {
            if (contract) {
              const next = validatePlayground(contract, {
                [property.name]: value,
              });
              if (!Object.keys(next.errors).length) {
                overrides.value[key] = {
                  ...overrides.value[key],
                  ...next.values,
                };
              }
            }
          },
        ]),
      );
      const slots = Object.fromEntries(
        Object.entries(baseline.value.slots).map(([name, value]) => [
          name,
          playgroundSlotIcon(contract?.bindings, name, value) ?? (() => value),
        ]),
      );
      return h(
        entry!.component,
        {
          ...mappedProps(contract?.bindings, { ...values, ...effective }),
          ...listeners,
          key,
        },
        slots,
      );
    }
    return () => {
      const contract = standardContract.value;
      const missing = contract
        ? missingAppProps(contract, baseline.value.values)
        : [];
      if (missing.length) {
        if (query.has("capture")) {
          throw new Error(
            "Не заданы обязательные свойства: " + missing.join(", "),
          );
        }
        return h(
          "p",
          { role: "status" },
          "Задайте значения для обязательных свойств: " + missing.join(", "),
        );
      }
      return gallery
        ? h("div", { class: "samples" }, samples.value.map(renderSample))
        : renderSample(samples.value[0]!);
    };
  });

const playground =
  query.get("playground") === "1" && load && primitive
    ? defineAsyncComponent(async () => {
        const [component, contract] = await Promise.all([
          load(),
          playgroundContract(contractUrl, primitive, controller.signal),
        ]);
        if (!contract) {
          throw new Error("Описание компонента не найдено.");
        }
        activeContract.value = contract;
        if (channel) {
          window.addEventListener("message", receive);
          send({ type: "ready" });
        } else {
          const baseline = playgroundBaseline(contract, {
            props: { ...entry?.defaults, ...entry?.state?.props },
            slots: entry?.state?.slots,
          });
          const result = validatePlayground(
            contract,
            { ...baseline.values, ...JSON.parse(query.get("props") ?? "{}") },
            { ...baseline.slots, ...JSON.parse(query.get("slots") ?? "{}") },
          );
          const rows =
            query.get("matrix") === "1" && contract.matrix?.mode === "shared"
              ? matrixVariants(contract).filter(({ exclusion }) => !exclusion)
              : [{ label: "Предпросмотр", combination: {} }];
          cells.value = rows.map(({ label, combination }) => ({
            id: label,
            values: { ...result.values, ...combination },
            slots: result.slots,
          }));
        }

        function sample(cell: PreviewCell) {
          const currentContract = activeContract.value ?? contract;
          if (!currentContract) {
            return;
          }
          const models = playgroundModels(currentContract);
          const handlers: Record<string, (...args: unknown[]) => void> = {};
          for (const event of currentContract.events ?? []) {
            const name = event.name;
            const property = [...models.values()].find(
              (property) =>
                name.startsWith("update:") &&
                kebab(name.slice(7)) === kebab(property.name),
            );
            const normalized = name.replace(/-([a-z])/gu, (_, letter: string) =>
              letter.toUpperCase(),
            );
            const handler =
              "on" + normalized.charAt(0).toUpperCase() + normalized.slice(1);
            handlers[handler] ??= (...args: unknown[]) => {
              send({
                type: "event",
                cell: cell.id,
                name,
                args:
                  cell.values.type === "password"
                    ? ["[скрыто]"]
                    : previewEventArgs(args),
              });
              if (!property) {
                return;
              }
              const result = validatePlayground(currentContract, {
                [property.name]: args[0],
              });
              if (Object.keys(result.errors).length) {
                return;
              }
              cells.value = cells.value.map((current) =>
                current.id === cell.id
                  ? {
                      ...current,
                      values: { ...current.values, ...result.values },
                    }
                  : current,
              );
              send({
                type: "model",
                cell: cell.id,
                name: property.name,
                value: result.values[property.name],
              });
            };
          }
          const slots = Object.fromEntries(
            Object.entries(cell.slots).map(([name, value]) => [
              name,
              playgroundSlotIcon(currentContract.bindings, name, value) ??
                (() => value),
            ]),
          );
          const bindings = {
            ...handlers,
            ...mappedProps(currentContract.bindings, cell.values, cell.id),
          };
          if (authorInstance && entry) {
            return h(entry.component, {
              key: cell.id,
              state,
              fixture,
              playground: { instance: authorInstance, bindings, slots },
            });
          }
          return h(component, { ...bindings, key: cell.id }, slots);
        }
        return () =>
          cells.value.length === 1
            ? sample(cells.value[0]!)
            : h(
                "div",
                { class: "variant-matrix" },
                cells.value.map((cell) =>
                  h("figure", { key: cell.id }, [
                    h("figcaption", cell.id),
                    sample(cell),
                  ]),
                ),
              );
      })
    : undefined;

const hot = import.meta.hot;
if (hot && (playground ? primitive && channel : standard)) {
  let latest = 0;
  const refresh = async () => {
    const request = ++latest;
    try {
      const contract = await loadStandardContract();
      if (!contract || request !== latest || controller.signal.aborted) {
        return;
      }
      if (playground) {
        activeContract.value = contract;
        send({ type: "ready" });
      } else {
        standardContract.value = contract;
      }
    } catch (reason) {
      if (request === latest && !controller.signal.aborted) {
        console.warn("Не удалось обновить контракт фрейма.", reason);
      }
    }
  };
  // Vite оповещает все фреймы и о правках посторонних HTML. Без пути он
  // перезагружает всю витрину, включая текущий фрейм.
  const reload = ({ path }: { path?: string }) => {
    if (!path) {
      controller.abort();
    }
  };
  window.addEventListener(
    "pagehide",
    (event) => {
      if (!event.persisted) {
        controller.abort();
      }
    },
    { signal: controller.signal },
  );
  hot.on("design:system-updated", refresh);
  hot.on("vite:beforeFullReload", reload);
  onScopeDispose(() => {
    hot.off("design:system-updated", refresh);
    hot.off("vite:beforeFullReload", reload);
  });
}

onScopeDispose(() => {
  controller.abort();
  window.removeEventListener("message", receive);
});

onErrorCaptured((reason) => {
  if (
    !controller.signal.aborted &&
    (!(reason instanceof Error) || !demoFailures.has(reason))
  ) {
    render.designRender = "failed";
    error.value = String(reason);
  }
  return false;
});
</script>
<template>
  <Suspense @pending="initializing" @resolve="rendered">
    <main v-if="!entry || error" role="alert">
      <h1>Фрейм недоступен</h1>
      <p>{{ error || id }}</p>
      <a href="./index.html">Открыть каталог</a>
    </main>
    <main v-else-if="playground" class="sample">
      <component :is="playground" />
    </main>
    <component :is="shell" v-else-if="shell && entry.descriptor.activeRoute"
      ><component :is="standard" v-if="standard" /><component
        :is="entry.component"
        v-else
        :key="id"
        :state="state"
        :fixture="fixture"
    /></component>
    <template v-else-if="entry.descriptor.section === 'screens'">
      <component :is="standard" v-if="standard" />
      <component
        :is="entry.component"
        v-else
        :state="state"
        :fixture="fixture"
      />
    </template>
    <main v-else class="sample">
      <component :is="standard" v-if="standard" />
      <component
        :is="entry.component"
        v-else
        :state="state"
        :fixture="fixture"
      />
    </main>
  </Suspense>
</template>
<style lang="scss">
.sample {
  padding: var(--spacing-07);
}
.variant-matrix {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(13rem, 100%), 1fr));
  gap: var(--spacing-05);

  figure {
    min-inline-size: 0;
    margin: 0;
    padding: var(--spacing-04);
    border: 1px solid var(--divider-default-color);
    border-radius: var(--radius-medium);
  }

  figcaption,
  p {
    margin: 0 0 var(--spacing-03);
    font-size: var(--type-p-s-font-size);
  }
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
