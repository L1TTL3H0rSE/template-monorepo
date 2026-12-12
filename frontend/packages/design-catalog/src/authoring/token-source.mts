import ts from "typescript";

import {
  tokenValues,
  variantsKey,
  type TokenAxis,
  type TokenValue,
} from "../token-values.mts";

type Theme = { axis: TokenAxis; id: string };
export interface TokenChange {
  name: string;
  value: string;
  variant?: Theme;
}
type Values = ReturnType<typeof tokenValues>;

function literal(token: TokenValue, value: string, values: Values) {
  if (value.startsWith("--")) {
    const alias = values.base.find((item) => item.name === value.slice(2));
    if (!alias || alias.kind !== token.kind) {
      throw new Error("Выберите токен того же типа.");
    }
    return "{" + alias.path + "}";
  }
  if (token.kind === "spacing") {
    const match = /^(\d+(?:\.\d+)?)(px|rem)$/u.exec(value);
    if (!match) {
      throw new Error("Укажите отступ в px или rem.");
    }
    return { value: Number(match[1]), unit: match[2] };
  }
  if (!/^#[\da-f]{6}(?:[\da-f]{2})?$/iu.test(value)) {
    throw new Error("Укажите цвет в формате #RRGGBB или #RRGGBBAA.");
  }
  const [red, green, blue, alpha = 1] = value
    .slice(1)
    .match(/../gu)!
    .map((byte) => +(Number.parseInt(byte, 16) / 255).toFixed(9));
  return { colorSpace: "srgb", components: [red, green, blue], alpha };
}

// JSON.stringify всего документа переставляет числовые имена и разворачивает
// массивы цветов. Заменяем только диапазон нужного узла JSON.
function replaceJson(source: string, path: string[], value: unknown): string {
  const file = ts.parseJsonText("design-tokens.json", source);
  const statement = file.statements[0];
  if (!statement || !ts.isExpressionStatement(statement)) {
    throw new Error("Проверьте design-tokens.json.");
  }
  let node: ts.Expression = statement.expression;
  const inline = (data: unknown) =>
    JSON.stringify(data).replaceAll('":', '": ').replaceAll(",", ", ");
  for (const [index, key] of path.entries()) {
    if (!ts.isObjectLiteralExpression(node)) {
      throw new Error("Проверьте группу " + key);
    }
    const entries = node.properties.filter(
      (entry): entry is ts.PropertyAssignment =>
        ts.isPropertyAssignment(entry) &&
        ts.isStringLiteral(entry.name) &&
        entry.name.text === key,
    );
    if (entries.length > 1) {
      throw new Error("Повторяющийся ключ в design-tokens.json: " + key);
    }
    const property = entries[0];
    if (!property) {
      if (value === undefined) {
        throw new Error("У токена уже базовое значение.");
      }
      const nested = path
        .slice(index + 1)
        .reduceRight<unknown>((out, key) => ({ [key]: out }), value);
      const last = node.properties.at(-1);
      const offset = last?.end ?? node.getStart(file) + 1;
      const newline = source.includes("\r\n") ? "\r\n" : "\n";
      return (
        source.slice(0, offset) +
        (last ? "," : "") +
        newline +
        "  ".repeat(index + 1) +
        JSON.stringify(key) +
        ": " +
        inline(nested) +
        (last ? "" : newline + "  ".repeat(index)) +
        source.slice(offset)
      );
    }
    if (index === path.length - 1 && value === undefined) {
      if (
        !ts.isObjectLiteralExpression(property.initializer) ||
        property.initializer.properties.length !== 1
      ) {
        throw new Error(
          "Для варианта заданы дополнительные поля. Сохраните их вручную перед сбросом.",
        );
      }
      const i = node.properties.indexOf(property);
      const prev = node.properties[i - 1];
      const next = node.properties[i + 1];
      const start = prev?.end ?? property.getStart(file);
      const end = next && !prev ? next.getStart(file) : property.end;
      return source.slice(0, start) + source.slice(end);
    }
    node = property.initializer;
  }
  return (
    source.slice(0, node.getStart(file)) +
    inline(value) +
    source.slice(node.end)
  );
}

export function selectedTokens(values: Values, variant?: Theme) {
  return (
    (variant &&
      values.variants.find(
        (item) => item.axis === variant.axis && item.id === variant.id,
      )?.tokens) ??
    values.base
  );
}

export function changeToken(
  source: string,
  { name, value, variant }: TokenChange,
) {
  const current = tokenValues(JSON.parse(source));
  const before = selectedTokens(current, variant);
  const token = before.find((t) => t.name === name);
  if (!token) {
    throw new Error("Неизвестный общий токен: " + name);
  }
  if (
    variant &&
    ((token.kind === "spacing") !== (variant.axis === "density") ||
      !/^[a-z][a-z0-9-]{0,63}$/u.test(variant.id))
  ) {
    throw new Error("Для отступов доступна плотность, для цветов — тема.");
  }
  const reset = value === "inherit";
  if (reset && !variant) {
    throw new Error("Удалять базовый токен нельзя.");
  }
  const path = variant
    ? [
        "$extensions",
        variantsKey,
        variant.axis === "theme" ? "themes" : "densities",
        variant.id,
        token.path,
      ]
    : token.path.split(".");
  const edited = reset
    ? replaceJson(source, path, undefined)
    : replaceJson(source, [...path, "$value"], literal(token, value, current));
  const next = tokenValues(JSON.parse(edited));
  const after = selectedTokens(next, variant);
  const names = new Set([name]);
  // Любая тема может наследовать изменившийся токен косвенно через алиас.
  for (const tokens of [
    after,
    ...(variant ? [] : next.variants.map((item) => item.tokens)),
  ]) {
    const pending = [name];
    for (const key of pending) {
      for (const row of tokens) {
        if (row.alias === key && !pending.includes(row.name)) {
          pending.push(row.name);
          names.add(row.name);
        }
      }
    }
  }
  const affected = [...names];
  return {
    edited,
    affected,
    previous: before.filter((t) => names.has(t.name)),
    updated: after.filter((t) => names.has(t.name)),
  };
}
