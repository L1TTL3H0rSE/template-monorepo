type Variable = {
  name: string;
  variableCollectionId: string;
  resolvedType: string;
  valuesByMode: Record<string, unknown>;
};
type Value = { unit: string; value: string | number };
function object(input: unknown): input is Record<string, unknown> {
  return !!input && typeof input === "object" && !Array.isArray(input);
}
function rgba(values: unknown[]): Value | undefined {
  if (
    values.length !== 4 ||
    !values.every((v) => typeof v === "number" && v >= 0 && v <= 1)
  ) {
    return;
  }
  return {
    value: values.map((c) => Math.round(Number(c) * 255)).join(","),
    unit: "rgba",
  };
}
function normalize(input: unknown): Value | undefined {
  if (typeof input === "number" || typeof input === "string") {
    return { value: input, unit: typeof input };
  }
  if (!object(input)) {
    return;
  }
  if (typeof input.value === "number" && typeof input.unit === "string") {
    return { value: input.value, unit: input.unit };
  }
  if (input.colorSpace === "srgb" && Array.isArray(input.components)) {
    return rgba([...input.components, input.alpha ?? 1]);
  }
  return rgba([input.r, input.g, input.b, input.a ?? 1]);
}

export function variableCandidates(
  variables: Record<string, Variable>,
  tokens: unknown,
) {
  const entries: { path: string; token: Value }[] = [];
  function walk(node: unknown, path: string[]) {
    if (!object(node)) {
      return;
    }
    const token = normalize(node.$value);
    if (token) {
      entries.push({ path: path.join("/"), token });
    } else {
      for (const [key, value] of Object.entries(node)) {
        if (!key.startsWith("$")) {
          walk(value, [...path, key]);
        }
      }
    }
  }
  walk(tokens, []);
  return Object.values(variables).flatMap((variable) =>
    Object.entries(variable.valuesByMode).map(([mode, raw]) => {
      const value = normalize(raw);
      const candidates = entries.flatMap(({ path, token }) => {
        const sameName =
          path === variable.name ||
          path.split("/").at(-1) === variable.name.split("/").at(-1);
        const sameValue =
          value && value.unit === token.unit && value.value === token.value;
        if (!sameName && !sameValue) {
          return [];
        }
        return [
          {
            path,
            token,
            match: sameValue
              ? "value"
              : !value
                ? "unresolved"
                : value.unit !== token.unit
                  ? "unit"
                  : "different",
          },
        ];
      });
      return {
        collection: variable.variableCollectionId,
        mode,
        name: variable.name,
        type: variable.resolvedType,
        value: value ?? raw,
        candidates,
      };
    }),
  );
}
