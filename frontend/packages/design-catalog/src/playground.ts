import {
  playgroundMapping,
  playgroundMappings,
  playgroundSlotIcon,
  type PlaygroundBindings,
} from "./playgroundMappings.ts";

export type Value =
  string | number | boolean | null | Value[] | { [key: string]: Value };
export type Values = Record<string, Value>;
export type Slots = Record<string, string>;
type SemanticEditor =
  | { kind: "date" | "color" }
  | { kind: "range"; minimum: number; maximum: number; step?: number }
  | { kind: "token"; options: string[] };
export type Property = {
  name: string;
  type?: string;
  default?: string;
  required?: boolean;
  editor?: SemanticEditor;
  control?: {
    kind: "enum" | "boolean" | "string" | "number" | "json";
    options: (string | number)[];
    initial?: Value;
  };
};
export type ComponentContract = {
  id: string;
  name: string;
  componentPackage?: string;
  bindings?: PlaygroundBindings;
  props: Property[];
  events?: { name: string }[];
  slots: { name: string; description: string; initial?: string }[];
  example?: { props?: Values; slots?: Slots };
  matrix?: {
    mode?: "shared" | "isolated";
    axes?: string[];
    excluded?: { match: Values; reason: string }[];
  };
};

function validComponentPackage(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/u.test(value)
  );
}

export async function playgroundContract(
  url: URL,
  primitive: string,
  signal?: AbortSignal,
) {
  const response = await fetch(url, { signal, cache: "no-cache" });
  if (!response.ok) {
    throw new Error(String(response.status));
  }
  const catalog: {
    componentPackage?: unknown;
    components: ComponentContract[];
  } = await response.json();
  const contract = catalog.components.find(
    ({ id, name }) => id === primitive || name === primitive,
  );
  if (contract) {
    const componentPackage =
      contract.componentPackage ?? catalog.componentPackage;
    return {
      ...contract,
      componentPackage: validComponentPackage(componentPackage)
        ? componentPackage
        : undefined,
    };
  }
}

export const kebab = (name: string) =>
  name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();

export function playgroundModels(contract: ComponentContract) {
  const models = new Map<string, Property>();
  for (const { name } of contract.events ?? []) {
    if (!name.startsWith("update:")) {
      continue;
    }
    const model = kebab(name.slice(7));
    const property = contract.props.find(
      ({ name }) => kebab(name) === model && safeName(name),
    );
    if (property) {
      models.set(property.name, property);
    }
  }
  return models;
}

export function playgroundAuthorEvents(contract: ComponentContract) {
  const modelNames = new Set([...playgroundModels(contract).keys()].map(kebab));
  return [
    ...new Set(
      (contract.events ?? [])
        .map(({ name }) => name)
        .filter(
          (name) =>
            /^[a-z][\w:-]*$/iu.test(name) &&
            !(
              name.startsWith("update:") && modelNames.has(kebab(name.slice(7)))
            ),
        ),
    ),
  ];
}

export function playgroundControls(contract: ComponentContract) {
  const controls: Property[] = [];
  for (const property of contract.props) {
    const { name, control, editor, type } = property;
    const mapping = playgroundMappings(contract.bindings, name);
    if (mapping) {
      controls.push({
        ...property,
        control: { kind: "enum", options: Object.keys(mapping) },
      });
    } else if (editor?.kind === "token" && safeName(name)) {
      controls.push({
        ...property,
        control: { kind: "enum", options: editor.options },
      });
    } else if (
      safeName(name) &&
      (control ||
        editor ||
        (type && /\[\]|\b(?:array|record|object|unknown)\b|\{/iu.test(type)))
    ) {
      controls.push(property);
    }
  }
  return controls;
}

export function playgroundDemo(property: Property): Value | undefined {
  const { control, editor, name, type } = property;
  const seed = [...name].reduce(
    (value, char) => (Math.imul(value, 31) + char.charCodeAt(0)) >>> 0,
    42,
  );
  const sampleNumber = seed % 100;
  const sampleText = `Пример ${name} ${sampleNumber}`;
  switch (editor?.kind) {
    case "color":
      return "#" + (seed % 0x1000000).toString(16).padStart(6, "0");
    case "date":
      return "2026-01-" + String((seed % 28) + 1).padStart(2, "0");
    case "range":
      return editor.minimum;
    case "token":
      return editor.options[0];
  }
  switch (control?.kind) {
    case "string":
      return sampleText;
    case "number":
      return sampleNumber;
    case "boolean":
      return true;
    case "enum":
      return control.options[0];
  }
  const source = type ?? "";
  if (/\bnumber\[\]|\bArray<number>/u.test(source)) {
    return [sampleNumber];
  }
  if (/\bstring\[\]|\bArray<string>/u.test(source)) {
    return [sampleText];
  }
  return /\[\]|\barray\b/iu.test(source) ? [] : {};
}

function checkSemanticValue(editor: SemanticEditor | undefined, value: Value) {
  if (!editor) {
    return;
  }
  if (
    editor.kind === "range" &&
    (typeof value !== "number" ||
      value < editor.minimum ||
      value > editor.maximum)
  ) {
    throw new Error(`Укажите число от ${editor.minimum} до ${editor.maximum}.`);
  }
  if (
    editor.kind === "color" &&
    (typeof value !== "string" || !/^#[0-9a-f]{6}$/iu.test(value))
  ) {
    throw new Error("Укажите цвет в формате #RRGGBB.");
  }
  if (editor.kind === "date") {
    const time =
      typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(value)
        ? Date.parse(value)
        : NaN;
    if (
      !Number.isFinite(time) ||
      new Date(time).toISOString().slice(0, 10) !== value
    ) {
      throw new Error("Укажите календарную дату в формате ГГГГ-ММ-ДД.");
    }
  }
  if (
    editor.kind === "token" &&
    (typeof value !== "string" || !editor.options.includes(value))
  ) {
    throw new Error("Выберите токен из списка.");
  }
}

export function axisOptions(property: Property): Value[] {
  return property.control?.kind === "boolean"
    ? [true, false]
    : (property.control?.options ?? []);
}

export function matrixAxes(contract?: ComponentContract) {
  return (contract?.props ?? []).filter(
    (property) => safeName(property.name) && axisOptions(property).length > 0,
  );
}

export function matrixVariants(
  contract?: ComponentContract,
  axes = contract?.matrix?.axes ?? ["variant", "size", "color"],
  filters: Values = {},
) {
  const byName = new Map(
    matrixAxes(contract).map((property) => [property.name, property]),
  );
  const combinations: Values[] = [{}];
  let rows = combinations;
  for (const name of new Set(axes)) {
    const property = byName.get(name);
    if (!property) {
      continue;
    }
    const selection = filters[name];
    const options = axisOptions(property).filter(
      (value) => !Array.isArray(selection) || selection.includes(value),
    );
    rows = rows.flatMap((row) =>
      options.map((value) => ({ ...row, [name]: value })),
    );
  }
  return rows.map((combination) => ({
    combination,
    label:
      Object.entries(combination)
        .map(([name, value]) => `${name}: ${value}`)
        .join(" · ") || "Общие параметры",
    exclusion: contract?.matrix?.excluded?.find(({ match }) =>
      Object.entries(match).every(
        ([name, value]) => combination[name] === value,
      ),
    )?.reason,
  }));
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  [null, Object.prototype].includes(Object.getPrototypeOf(value));

function safeName(name: string) {
  return (
    /^[a-z][\w-]*$/iu.test(name) &&
    !/^on/iu.test(name) &&
    !/^(?:is|key|ref|innerhtml|textcontent|constructor|prototype|srcdoc|formaction|action)$/iu.test(
      name,
    )
  );
}

function checkLink(value: string) {
  if (!value) {
    return;
  }
  if (
    /^\s|^[/\\]{2}/u.test(value) ||
    [...value].some((char) => char.charCodeAt(0) < 32)
  ) {
    throw new Error("Укажите полный HTTP(S)-адрес или относительный путь.");
  }
  const url = new URL(value, "https://catalog.invalid/");
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    (/^https?:/iu.test(value) && !/^https?:\/\/[^/]/iu.test(value))
  ) {
    throw new Error("Укажите полный HTTP(S)-адрес или относительный путь.");
  }
}

function checkValue(
  value: unknown,
  path: string,
  depth = 0,
): asserts value is Value {
  if (depth > 20) {
    throw new Error(`${path}: слишком большая вложенность.`);
  }
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  ) {
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) =>
      checkValue(item, `${path}[${index}]`, depth + 1),
    );
    return;
  }
  if (isObject(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (
        /^(?:__proto__|constructor|prototype|innerhtml|srcdoc)$/iu.test(key)
      ) {
        throw new Error(`${path}.${key}: недопустимое имя.`);
      }
      checkValue(item, `${path}.${key}`, depth + 1);
    }
    return;
  }
  throw new Error(`${path}: требуется значение JSON.`);
}

function checkCollection(type: string | undefined, value: Value, name: string) {
  const variants = type?.split(/\s*\|\s*/u) ?? [];
  const present = variants.filter(
    (variant) => variant !== "undefined" && variant !== "null",
  );
  if (present.length !== 1 || (value === null && variants.includes("null"))) {
    return;
  }
  const given = present[0]!.trim();
  const element =
    /^(?:readonly\s+)?([\w.$]+(?:<[^(){}]+>)?)\[\]$/u.exec(given)?.[1] ??
    /^(?:ReadonlyArray|Array)<(.+)>$/u.exec(given)?.[1];
  if (!element) {
    return;
  }
  if (!Array.isArray(value)) {
    throw new Error(`${name}: требуется массив.`);
  }
  if (["number", "string", "boolean"].includes(element)) {
    const invalid = value.findIndex((entry) => typeof entry !== element);
    if (invalid >= 0) {
      throw new Error(
        `${name}[${invalid}]: элемент не соответствует типу ${element}.`,
      );
    }
  }
}

export function validatePlayground(
  contract: ComponentContract,
  input: unknown,
  rawSlots: unknown = {},
): { values: Values; slots: Slots; errors: Record<string, string> } {
  const values: Values = {};
  const slots: Slots = {};
  const errors: Record<string, string> = Object.create(null);
  if (!isObject(input) || !isObject(rawSlots)) {
    errors._ = "Параметры и слоты должны быть объектами.";
    return { values, slots, errors };
  }
  const properties = new Map(
    contract.props.map((property) => [kebab(property.name), property]),
  );
  for (const [name, value] of Object.entries(input)) {
    const property = properties.get(kebab(name));
    if (property && playgroundMappings(contract.bindings, property.name)) {
      if (playgroundMapping(contract.bindings, property.name, value)) {
        values[property.name] = value as string;
      } else {
        errors[property.name] = "Зарегистрированный вариант недоступен.";
      }
      continue;
    }
    if (!safeName(name) || !property || !safeName(property.name)) {
      errors[name] = "Свойство недоступно в этом контракте.";
      continue;
    }
    try {
      checkValue(value, name);
      checkCollection(property.type, value, name);
      checkSemanticValue(property.editor, value);
      const control = property.control;
      if (
        control?.kind === "enum" &&
        !control.options.some((option) => option === value)
      ) {
        throw new Error("Выберите значение из списка.");
      }
      if (
        control &&
        ["string", "number", "boolean"].includes(control.kind) &&
        typeof value !== control.kind
      ) {
        throw new Error("Значение не соответствует типу свойства.");
      }
      if (
        ["href", "src", "to"].includes(property.name.toLowerCase()) &&
        typeof value === "string"
      ) {
        checkLink(value);
      }
      values[property.name] = value;
    } catch (reason) {
      errors[name] = reason instanceof Error ? reason.message : String(reason);
    }
  }
  for (const [name, value] of Object.entries(rawSlots)) {
    if (
      !/^[\w-]+$/u.test(name) ||
      ["__proto__", "constructor", "prototype"].includes(name) ||
      !contract.slots.some((slot) => slot.name === name) ||
      typeof value !== "string"
    ) {
      errors[`slot:${name}`] =
        "Слот недоступен или значение не является строкой.";
    } else if (
      value.startsWith("@icon/") &&
      !playgroundSlotIcon(contract.bindings, name, value)
    ) {
      errors[`slot:${name}`] = "Зарегистрированный вариант слота недоступен.";
    } else {
      slots[name] = value;
    }
  }
  return { values, slots, errors };
}

export function playgroundBaseline(
  contract: ComponentContract,
  state?: { props?: unknown; slots?: unknown },
) {
  const defaults: Values = {};
  const slots: Slots = {};
  for (const { name, default: raw, control } of contract.props) {
    if (raw !== undefined) {
      try {
        defaults[name] = JSON.parse(raw);
      } catch {
        if (control?.kind === "string" || control?.kind === "enum") {
          defaults[name] = raw.replace(/^["']|["']$/g, "");
        }
      }
    }
    if (control?.initial !== undefined) {
      defaults[name] = control.initial;
    }
  }
  for (const slot of contract.slots) {
    if (slot.initial !== undefined) {
      slots[slot.name] = slot.initial;
    }
  }
  return validatePlayground(
    contract,
    {
      ...defaults,
      ...contract.example?.props,
      ...(isObject(state?.props) ? state.props : {}),
    },
    {
      ...slots,
      ...contract.example?.slots,
      ...(isObject(state?.slots) ? state.slots : {}),
    },
  );
}

export function playgroundValues(raw: string | null): Values {
  const values: unknown = JSON.parse(raw ?? "{}");
  if (!isObject(values)) {
    throw new Error("Параметры фрейма должны быть объектом.");
  }
  const props: Property[] = Object.keys(values).map((name) => ({ name }));
  const scalars = Object.fromEntries(
    Object.entries(values).filter(([, value]) =>
      ["string", "number", "boolean"].includes(typeof value),
    ),
  );
  return validatePlayground({ id: "", name: "", props, slots: [] }, scalars)
    .values;
}

const escapeAttribute = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

const literal = (value: Value) =>
  JSON.stringify(value).replace(/</g, "\\u003c");

export function playgroundSnippet(
  name: string | undefined,
  values: Values,
  slots: Slots,
  contract?: ComponentContract,
): string {
  if (!name) {
    return "";
  }
  const models = contract
    ? playgroundModels(contract)
    : new Map<string, Property>();
  const attributes: string[] = [];
  const declarations: string[] = [];
  let usesH = false;
  let usesRef = false;
  for (const [key, value] of Object.entries(values)) {
    const mapping =
      contract && playgroundMapping(contract.bindings, key, value);
    if (mapping) {
      usesH ||= mapping.kind === "component";
      const variable = `mapped${declarations.length + 1}`;
      attributes.push(`:${kebab(key)}="${variable}"`);
      declarations.push(`const ${variable} = ${mapping.source}`);
      continue;
    }
    if (models.has(key)) {
      usesRef = true;
      const variable = `model${declarations.length + 1}`;
      const directive =
        key === "modelValue" ? "v-model" : `v-model:${kebab(key)}`;
      attributes.push(`${directive}="${variable}"`);
      declarations.push(`const ${variable} = ref(${literal(value)})`);
    } else {
      const attribute = kebab(key);
      attributes.push(
        typeof value === "string"
          ? `${attribute}="${escapeAttribute(value)}"`
          : `:${attribute}="${escapeAttribute(literal(value))}"`,
      );
    }
  }
  const tag = [name, ...attributes].join(" ");
  const content = Object.entries(slots).map(([slot, value]) =>
    contract && playgroundSlotIcon(contract.bindings, slot, value)
      ? `  <template #${slot}><span aria-hidden="true">⌕</span></template>`
      : `  <template #${slot}>{{ ${literal(value).replace(/&/g, "\\u0026").replace(/}/g, "\\u007d")} }}</template>`,
  );
  const template = content.length
    ? `<${tag}>\n${content.join("\n")}\n</${name}>`
    : `<${tag} />`;
  if (!contract) {
    return template;
  }
  const imports = [
    ...(usesH || usesRef
      ? [
          `import { ${[usesH && "h", usesRef && "ref"].filter(Boolean).join(", ")} } from "vue"`,
        ]
      : []),
    ...(validComponentPackage(contract.componentPackage)
      ? [`import { ${name} } from ${JSON.stringify(contract.componentPackage)}`]
      : [`// Импортируйте ${name} из пакета компонентов вашего проекта.`]),
  ];
  const events = playgroundAuthorEvents(contract);
  const authorNote = events.length
    ? `\n// Подключите обработчики исходного примера для событий ${events.join(", ")}.`
    : "";
  return `<script setup>\n${[...imports, "", ...declarations].join("\n")}${authorNote}\n</script>\n\n<template>\n${template}\n</template>`;
}
