// Подмножество DTCG, которое редактор умеет менять без потери семантики.
// Генератор CSS и предпросмотр используют один и тот же обход ссылок.
export const variantsKey = "com.starter.variants";
const cssFormatKey = "com.starter.css";
export type TokenAxis = "theme" | "density";
export type TokenKind = "color" | "channels" | "spacing";
type RecordMap = Record<string, unknown>;
type Definition = {
  path: string;
  name: string;
  group: string;
  kind: TokenKind;
  source: unknown;
};
export interface TokenValue extends Omit<Definition, "source"> {
  value: string;
  alias?: string;
  css: string;
}

function object(value: unknown, path: string): RecordMap {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Проверьте группу токенов " + path);
  }
  return value as RecordMap;
}

function entries(group: unknown, path: string) {
  return Object.entries(object(group, path)).filter(
    ([key]) => !key.startsWith("$"),
  );
}

function definitions(input: RecordMap) {
  const rows: Definition[] = [];
  for (const [palette, data] of entries(input.colors, "colors")) {
    const label = object(data, palette).$description;
    for (const [name, raw] of entries(data, palette)) {
      const path = "colors." + palette + "." + name;
      const token = object(raw, path);
      const ext = object(token.$extensions ?? {}, path);
      rows.push({
        path,
        name,
        group: typeof label === "string" ? label : palette,
        kind: ext[cssFormatKey] === "rgb-components" ? "channels" : "color",
        source: token.$value,
      });
    }
  }
  for (const [id, raw] of entries(input.spacing, "spacing")) {
    rows.push({
      path: "spacing." + id,
      name: "spacing-" + id,
      group: "Отступы",
      kind: "spacing",
      source: object(raw, id).$value,
    });
  }
  const known = new Set<string>();
  for (const row of rows) {
    if (!/^[a-z][a-z0-9-]{0,100}$/u.test(row.name) || known.has(row.name)) {
      throw new Error(
        "Повторяющееся или некорректное имя CSS-токена: " + row.name,
      );
    }
    known.add(row.name);
  }
  return rows;
}

function literal(value: unknown, kind: TokenKind, path: string) {
  const data = object(value, path);
  if (kind === "spacing") {
    const { value: n, unit } = data;
    if (
      typeof n !== "number" ||
      !Number.isFinite(n) ||
      n < 0 ||
      n > 8192 ||
      (unit !== "rem" && unit !== "px")
    ) {
      throw new Error("Ожидается неотрицательный отступ в px или rem: " + path);
    }
    return { value: n + unit, css: n + unit };
  }
  const { components, alpha = 1, colorSpace } = data;
  const valid = (n: unknown): n is number =>
    typeof n === "number" && n >= 0 && n <= 1;
  if (
    colorSpace !== "srgb" ||
    !Array.isArray(components) ||
    components.length !== 3 ||
    !components.every(valid) ||
    !valid(alpha) ||
    (kind === "channels" && alpha !== 1)
  ) {
    throw new Error("Проверьте компоненты sRGB и прозрачность цвета " + path);
  }
  const bytes = components.map((n) => Math.round(n * 255));
  if (alpha !== 1) {
    bytes.push(Math.round(alpha * 255));
  }
  const hex = "#" + bytes.map((n) => n.toString(16).padStart(2, "0")).join("");
  return { value: hex, css: kind === "channels" ? bytes.join(", ") : hex };
}

function resolveValues(
  rows: Definition[],
  overrides: RecordMap,
  axis?: TokenAxis,
) {
  const definitions = new Map(rows.map((row) => [row.path, row]));
  for (const key of Object.keys(overrides)) {
    const row = definitions.get(key);
    if (!row || (row.kind === "spacing") !== (axis === "density")) {
      throw new Error("Неизвестный токен или неверная ось темы: " + key);
    }
  }
  const memo = new Map<string, TokenValue>();
  function resolve(row: Definition, chain: string[]): TokenValue {
    const { path, name, kind, group } = row;
    if (chain.includes(path)) {
      throw new Error("Цикл ссылок токенов: " + [...chain, path].join(" → "));
    }
    const found = memo.get(path);
    if (found) {
      return found;
    }
    const source = Object.hasOwn(overrides, path)
      ? object(overrides[path], path).$value
      : row.source;
    const token = { path, name, group, kind };
    let output: TokenValue;
    if (typeof source === "string") {
      const alias = /^\{([^{}]+)\}$/u.exec(source)?.[1];
      const target = alias && definitions.get(alias);
      if (!target || target.kind !== kind) {
        throw new Error(
          "Неизвестная или несовместимая ссылка " + path + " → " + source,
        );
      }
      const linked = resolve(target, [...chain, path]);
      output = {
        ...token,
        alias: linked.name,
        value: linked.value,
        css: "var(--" + linked.name + ")",
      };
    } else {
      output = { ...token, ...literal(source, kind, path) };
    }
    memo.set(path, output);
    return output;
  }
  return rows.map((row) => resolve(row, []));
}

export function tokenValues(source: unknown) {
  const input = object(source, "$");
  const rows = definitions(input);
  const base = resolveValues(rows, {});
  const ext = object(input.$extensions ?? {}, "$extensions");
  const groups = object(ext[variantsKey] ?? {}, variantsKey);
  const variants = [];
  for (const axis of ["theme", "density"] as const) {
    const key = axis === "theme" ? "themes" : "densities";
    for (const [id, data] of Object.entries(object(groups[key] ?? {}, key))) {
      if (!/^[a-z][a-z0-9-]{0,63}$/u.test(id)) {
        throw new Error("Проверьте имя варианта " + id);
      }
      const overrides = object(data, id);
      variants.push({
        axis,
        id,
        overrides: Object.keys(overrides),
        tokens: resolveValues(rows, overrides, axis),
      });
    }
  }
  return { base, variants };
}

export function tokenCss(
  values: ReturnType<typeof tokenValues>,
  axis: TokenAxis,
) {
  const render = (selector: string, items: TokenValue[]) =>
    [
      selector + " {",
      ...items.map((t) => "  --" + t.name + ": " + t.css + ";"),
      "}",
    ].join("\n");
  const base = values.base.filter(
    (row) => (row.kind === "spacing") === (axis === "density"),
  );
  const sections = [render(":root", base)];
  for (const variant of values.variants) {
    if (variant.axis !== axis || !variant.overrides.length) {
      continue;
    }
    const rows = variant.tokens.filter((t) =>
      variant.overrides.includes(t.path),
    );
    sections.push(
      render(":root[data-" + axis + '="' + variant.id + '"]', rows),
    );
  }
  return sections.join("\n\n");
}
