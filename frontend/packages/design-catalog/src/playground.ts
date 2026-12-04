type Value = string | number | boolean;
export type Values = Record<string, Value>;
export type Slots = Record<string, string>;
export type Property = {
  name: string;
  control?: {
    kind: "enum" | "boolean" | "string" | "number";
    options: (string | number)[];
    initial?: Value;
  };
};
export type ComponentContract = {
  id: string;
  name: string;
  props: Property[];
  slots: { name: string; description: string; initial?: string }[];
  matrix?: {
    axes?: string[];
    excluded?: { match: Values; reason: string }[];
  };
};

export const sharedMatrixPrimitives = new Set([
  "Avatar",
  "Badge",
  "Button",
  "Card",
]);

export async function playgroundContract(
  url: URL,
  primitive: string,
  signal?: AbortSignal,
) {
  const response = await fetch(url, { signal, cache: "no-cache" });
  if (!response.ok) {
    throw new Error(String(response.status));
  }
  const catalog: { components: ComponentContract[] } = await response.json();
  return catalog.components.find(
    ({ id, name }) => id === primitive || name === primitive,
  );
}

export function matrixAxes(contract?: ComponentContract) {
  const names = contract?.matrix?.axes ?? ["variant", "size", "color"];
  return names.flatMap((name) =>
    (contract?.props ?? []).filter(
      (property) => property.name === name && property.control?.kind === "enum",
    ),
  );
}

export function matrixVariants(contract?: ComponentContract) {
  return matrixAxes(contract)
    .reduce<Values[]>(
      (rows, { name, control }) =>
        rows.flatMap((row) =>
          control!.options.map((value) => ({ ...row, [name]: value })),
        ),
      [{}],
    )
    .map((combination) => ({
      combination,
      label: Object.values(combination).join(" · "),
      exclusion: contract?.matrix?.excluded?.find(({ match }) =>
        Object.entries(match).every(
          ([name, value]) => combination[name] === value,
        ),
      )?.reason,
    }));
}

export function playgroundValues(raw: string | null): Values {
  const values: unknown = JSON.parse(raw ?? "{}");
  if (!values || typeof values !== "object" || Array.isArray(values)) {
    throw new Error("Параметры фрейма должны быть объектом.");
  }
  const clean: Values = Object.create(null);
  for (const [name, value] of Object.entries(values)) {
    if (
      !/^[a-z][\w-]*$/iu.test(name) ||
      /^(?:on|is$|key$|ref$|innerHTML$|textContent$|constructor$|prototype$|srcdoc$|formaction$|action$)/iu.test(
        name,
      )
    ) {
      continue;
    }
    if (
      typeof value !== "string" &&
      typeof value !== "number" &&
      typeof value !== "boolean"
    ) {
      continue;
    }
    if (
      ["href", "src", "to"].includes(name.toLowerCase()) &&
      typeof value === "string" &&
      !["http:", "https:"].includes(
        new URL(value, "https://catalog.invalid/").protocol,
      )
    ) {
      continue;
    }
    clean[name] = value;
  }
  return clean;
}
