import {
  computed,
  onMounted,
  onScopeDispose,
  ref,
  useId,
  watch,
  type Ref,
} from "vue";

import type { Slots, Value, Values } from "./playground";

export type PreviewCell = { id: string; values: Values; slots: Slots };
export type PreviewEvent = {
  source: string;
  name: string;
  args: unknown[];
  time: number;
};

function sameFields(before: Values, after: Values) {
  const keys = Object.keys(before);
  return (
    keys.length === Object.keys(after).length &&
    keys.every(
      (key) => JSON.stringify(before[key]) === JSON.stringify(after[key]),
    )
  );
}

function sameCells(before: PreviewCell[], after: PreviewCell[]) {
  return (
    before.length === after.length &&
    before.every((cell, index) => {
      const next = after[index]!;
      return (
        cell.id === next.id &&
        sameFields(cell.values, next.values) &&
        sameFields(cell.slots, next.slots)
      );
    })
  );
}

export function previewMessage(data: unknown, channel: string | null) {
  if (
    !channel ||
    !data ||
    typeof data !== "object" ||
    !("channel" in data) ||
    data.channel !== channel ||
    !("type" in data) ||
    typeof data.type !== "string"
  ) {
    return;
  }
  return data as Record<string, unknown> & { type: string };
}

export function previewEventArgs(args: unknown[]) {
  const clean = (value: unknown, depth: number): unknown => {
    if (depth > 3) {
      return "[…]";
    }
    if (typeof value === "string") {
      return value.length > 200 ? value.slice(0, 200) + "…" : value;
    }
    if (
      value === null ||
      typeof value === "boolean" ||
      typeof value === "number"
    ) {
      return value;
    }
    if (Array.isArray(value)) {
      return value.slice(0, 12).map((item) => clean(item, depth + 1));
    }
    if (
      value &&
      typeof value === "object" &&
      Object.getPrototypeOf(value) === Object.prototype
    ) {
      return Object.fromEntries(
        Object.entries(value)
          .slice(0, 12)
          .filter(
            ([name]) =>
              !/token|secret|password|authorization|cookie|file|__proto__|constructor|prototype/iu.test(
                name,
              ),
          )
          .map(([name, item]) => [name, clean(item, depth + 1)]),
      );
    }
    return "[не передаётся]";
  };
  return args.slice(0, 12).map((value) => clean(value, 0));
}

export function usePlaygroundPreview(
  frameUrl: () => string,
  cells: Ref<PreviewCell[]>,
  onModel: (cell: string, name: string, value: unknown) => void,
  onEvent: (event: PreviewEvent) => void,
) {
  const prefix = useId();
  const iframe = ref<HTMLIFrameElement>();
  const restartCount = ref(0);
  const ready = ref(false);
  const channel = computed(() => `${prefix}-${restartCount.value}`);
  const url = computed(() => {
    const url = new URL(frameUrl(), location.href);
    url.searchParams.set("playground", "1");
    url.searchParams.set("channel", channel.value);
    return url.href;
  });
  let generation = 0;
  let transmitted: PreviewCell[] = [];

  function send() {
    if (!ready.value || sameCells(transmitted, cells.value)) {
      return;
    }
    transmitted = JSON.parse(JSON.stringify(cells.value));
    iframe.value?.contentWindow?.postMessage(
      {
        channel: channel.value,
        type: "values",
        generation: ++generation,
        cells: transmitted,
      },
      new URL(url.value).origin,
    );
  }

  function receive(event: MessageEvent<unknown>) {
    if (
      event.source !== iframe.value?.contentWindow ||
      event.origin !== new URL(url.value).origin
    ) {
      return;
    }
    const message = previewMessage(event.data, channel.value);
    if (!message) {
      return;
    }
    if (message.type === "ready") {
      ready.value = true;
      transmitted = [];
      send();
      return;
    }
    if (
      !ready.value ||
      message.generation !== generation ||
      typeof message.cell !== "string" ||
      !cells.value.some(({ id }) => id === message.cell) ||
      typeof message.name !== "string"
    ) {
      return;
    }
    if (
      message.type === "model" &&
      /^[a-z][\w-]*$/iu.test(message.name) &&
      !["constructor", "prototype"].includes(message.name)
    ) {
      const cell = transmitted.find(({ id }) => id === message.cell);
      if (cell) {
        cell.values[message.name] = message.value as Value;
      }
      onModel(message.cell, message.name, message.value);
    } else if (message.type === "event" && Array.isArray(message.args)) {
      onEvent({
        source: message.cell,
        name: message.name,
        args: message.args,
        time: Date.now(),
      });
    }
  }

  onMounted(() => window.addEventListener("message", receive));
  onScopeDispose(() => window.removeEventListener("message", receive));
  watch(cells, send);
  watch(
    url,
    () => {
      ready.value = false;
      transmitted = [];
    },
    { flush: "sync" },
  );

  return { iframe, url, restart: () => restartCount.value++ };
}
