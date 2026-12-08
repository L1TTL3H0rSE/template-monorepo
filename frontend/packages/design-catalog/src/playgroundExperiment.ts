import {
  axisOptions,
  matrixAxes,
  validatePlayground,
  type ComponentContract,
  type Slots,
  type Values,
} from "./playground.ts";
import { isArtifactHtmlPath } from "./urls.ts";

export type ExperimentIdentity = {
  project: string;
  revision: string;
  frame: string;
  fixture?: string;
};
export type Experiment = ExperimentIdentity & {
  version: 1;
  values: Values;
  slots: Slots;
  device?: string;
  axes?: string[];
  filters?: Values;
  liveFields?: string[];
  prototype?: string;
};

export function experimentPrototype(value: unknown): string | undefined {
  if (
    typeof value === "string" &&
    value.startsWith("prototypes/") &&
    isArtifactHtmlPath(value)
  ) {
    return value;
  }
}

export function experimentKey({
  project,
  revision,
  frame,
  fixture,
}: ExperimentIdentity) {
  return JSON.stringify([project, revision, frame, fixture]);
}

export function readExperiment(
  raw: string,
  identity: ExperimentIdentity,
  contract: ComponentContract,
) {
  if (raw.length > 200_000) {
    throw new Error("Эксперимент превышает 200 КБ.");
  }
  const input = JSON.parse(raw);
  if (
    !input ||
    input.version !== 1 ||
    input.project !== identity.project ||
    input.frame !== identity.frame ||
    input.fixture !== identity.fixture
  ) {
    throw new Error("Выберите приложение, фрейм и фикстуру эксперимента.");
  }
  const result = validatePlayground(contract, input.values, input.slots);
  if ("_" in result.errors) {
    throw new Error(result.errors._);
  }
  const matrix = new Map(
    matrixAxes(contract).map((property) => [property.name, property]),
  );
  const axes = Array.isArray(input.axes)
    ? [
        ...new Set<string>(
          input.axes.filter(
            (name: unknown) => typeof name === "string" && matrix.has(name),
          ),
        ),
      ].slice(0, 6)
    : undefined;
  const filters: Values = {};
  for (const axis of axes ?? []) {
    const raw = input.filters?.[axis];
    if (Array.isArray(raw)) {
      filters[axis] = axisOptions(matrix.get(axis)!).filter((value) =>
        raw.includes(value),
      );
    }
  }
  return {
    ...result,
    prototype: experimentPrototype(input.prototype),
    axes,
    filters,
    device:
      typeof input.device === "string" && /^[\w-]{1,48}$/u.test(input.device)
        ? input.device
        : undefined,
    liveFields: Array.isArray(input.liveFields)
      ? [
          ...new Set<string>(
            input.liveFields.filter(
              (field: unknown) =>
                typeof field === "string" &&
                Object.hasOwn(result.values, field),
            ),
          ),
        ]
      : [],
    changedRevision: input.revision !== identity.revision,
  };
}

const memory = new Map<string, string>();

export function rememberExperiment(key: string, raw?: string) {
  if (raw !== undefined) {
    memory.set(key, raw);
  }
  try {
    if (raw !== undefined) {
      sessionStorage.setItem("opendesign:experiment:" + key, raw);
    } else {
      return (
        memory.get(key) ??
        sessionStorage.getItem("opendesign:experiment:" + key)
      );
    }
  } catch {
    return memory.get(key);
  }
}

async function database() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("opendesign", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("presets");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

export async function localPreset(key: string, raw?: string) {
  const db = await database();
  try {
    return await new Promise<string | undefined>((resolve, reject) => {
      const transaction = db.transaction(
        "presets",
        raw === undefined ? "readonly" : "readwrite",
      );
      const store = transaction.objectStore("presets");
      const request = raw === undefined ? store.get(key) : store.put(raw, key);
      transaction.onabort = () => reject(transaction.error);
      transaction.oncomplete = () =>
        resolve(raw === undefined ? request.result : undefined);
    });
  } finally {
    db.close();
  }
}
