export function playgroundValues(
  raw: string | null,
): Record<string, string | boolean | number> {
  const values: unknown = JSON.parse(raw ?? "{}");
  if (!values || typeof values !== "object" || Array.isArray(values)) {
    throw new Error("Параметры фрейма должны быть объектом.");
  }
  const clean: Record<string, string | boolean | number> = Object.create(null);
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
