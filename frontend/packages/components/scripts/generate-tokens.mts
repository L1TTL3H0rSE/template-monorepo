import assert from "node:assert/strict";
import {
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";

import { tokenCss, tokenValues } from "@starter/design-catalog/tokens";

import rawSource from "../src/design-tokens.json" with { type: "json" };

type Group<Member> = Record<string, Member | string>;
type Token<Value> = { $value: Value; $extensions?: Record<string, string> };
type Dimension = { value: number; unit: string };
type Typography = {
  fontFamily: string;
  fontSize: Dimension;
  fontWeight: number;
  letterSpacing: Dimension;
  lineHeight: number;
};
type CssProperty = [name: string, value: string];

const source: {
  radius: Group<Token<Dimension | number>>;
  layers: Group<Token<number>>;
  modal: Group<Token<Dimension>>;
  breakpoints: Group<Token<Dimension>>;
  typography: Group<Token<Typography>>;
  font: Record<string, Token<string[]>>;
} = rawSource;

const banner =
  "Сгенерировано из src/design-tokens.json. Измените токен и запустите pnpm generate.";
export function writeChanged(file: URL, content: string) {
  if (!existsSync(file) || readFileSync(file, "utf8") !== content) {
    const next = new URL(file.href + "." + process.pid + ".tmp");
    try {
      writeFileSync(next, content);
      renameSync(next, file);
    } finally {
      rmSync(next, { force: true });
    }
  }
}
const src = (file: string) => new URL("../src/" + file, import.meta.url);
const scss = (file: string, content: string) =>
  writeChanged(
    src("assets/scss/" + file),
    "// " + banner + "\n\n" + content + "\n",
  );
function entries<Member>(group: Group<Member>): [string, Member][] {
  return Object.entries(group).filter(
    (entry): entry is [string, Member] => !entry[0].startsWith("$"),
  );
}

const dimension = ({ value, unit }: Dimension) => value + unit;

function values<Value>(
  group: Group<Token<Value>>,
  prefix: string,
  format: (value: Value) => string,
): CssProperty[] {
  return entries(group).map(([name, token]) => [
    prefix + name,
    format(token.$value),
  ]);
}

const properties = (variables: CssProperty[]) =>
  [
    ":root {",
    ...variables.map(([name, value]) => `  --${name}: ${value};`),
    "}",
  ].join("\n");
const editable = tokenValues(rawSource);
const palettes = new Map<string, CssProperty[]>();
const spacing: CssProperty[] = [];
for (const token of editable.base) {
  if (token.kind === "spacing") {
    spacing.push([token.name, token.value]);
  } else {
    const palette = palettes.get(token.group) ?? [];
    palette.push([
      token.name,
      token.kind === "channels" ? token.css : token.value,
    ]);
    palettes.set(token.group, palette);
  }
}
const colors = [...palettes].map(([label, colors]) => ({ label, colors }));
const radii = values(source.radius, "radius-", (value) =>
  typeof value === "number" ? `${value * 100}%` : dimension(value),
);
const layers = values(source.layers, "z-index-", String);
const modalWidths = values(source.modal, "modal-width-", dimension);
const breakpoints = values(source.breakpoints, "breakpoint-", dimension).sort(
  ([, a], [, b]) => Number.parseInt(a) - Number.parseInt(b),
);
const typography = entries(source.typography).map<
  [string, Record<string, string>]
>(([name, { $value }]) => {
  const { fontSize, fontWeight, letterSpacing, lineHeight } = $value;
  const family =
    source.font[$value.fontFamily.slice("{font.".length, -1)]?.$value;
  assert.ok(family, `Не найден шрифт для роли ${name}: ${$value.fontFamily}`);
  return [
    name,
    {
      "font-family": family.join(", "),
      "font-weight": String(fontWeight),
      "font-size": dimension(fontSize),
      "line-height": dimension({
        value: +(fontSize.value * lineHeight).toFixed(7),
        unit: fontSize.unit,
      }),
      "letter-spacing": dimension(letterSpacing),
    },
  ];
});
const typographyVariables = typography.flatMap<CssProperty>(([role, rule]) =>
  Object.entries(rule).map<CssProperty>(([name, value]) => [
    `type-${role}-${name}`,
    value,
  ]),
);
const scssValues = (tokens: CssProperty[]) =>
  tokens.map(([name, value]) => `$${name}: ${value};`).join("\n");
scss("colors.scss", tokenCss(editable, "theme"));
scss("spacings.scss", tokenCss(editable, "density"));
scss("variables.scss", scssValues([...layers, ...radii]));
scss("_breakpoints.scss", scssValues(breakpoints));
scss(
  "_runtime-tokens.scss",
  properties([
    ...radii,
    ...layers,
    ...breakpoints,
    ...modalWidths,
    ...typographyVariables,
  ]),
);
scss(
  "_typography-api.scss",
  [
    ...typography.map(([role, rule]) =>
      [
        `%${role} {`,
        ...Object.entries(rule)
          .filter(
            ([name, value]) =>
              name !== "letter-spacing" || Number.parseFloat(value) !== 0,
          )
          .map(([name]) => `  ${name}: var(--type-${role}-${name});`),
        "}",
        "",
      ].join("\n"),
    ),
    "@mixin typography($token) {",
    ...typography.flatMap(([role], index) => [
      `  ${index ? "} @else " : "@"}if $token == ${role} {`,
      `    @extend %${role};`,
    ]),
    "  } @else {",
    '    @error "Unknown typography token: #{$token}";',
    "  }",
    "}",
  ].join("\n"),
);
scss(
  "_typography-classes.scss",
  [
    '@use "./typography-api" as *;',
    "",
    ...typography.map(
      ([role]) => `.type-${role} { @include typography(${role}); }`,
    ),
  ].join("\n"),
);
scss(
  "_html-responsive.scss",
  [
    '@use "./breakpoints" as *;',
    "",
    "@media (max-width: $breakpoint-tablet) {",
    "  .prototype-page__header-inner {",
    "    flex-direction: column;",
    "    align-items: flex-start;",
    "    gap: var(--spacing-04);",
    "  }",
    "}",
  ].join("\n"),
);

writeChanged(
  src("utils/_breakpoints.ts"),
  [
    "/* " + banner + " */",
    "",
    "export const breakpoints = {",
    ...breakpoints.map(
      ([name, value]) =>
        `  ${name.slice("breakpoint-".length)}: ${Number.parseInt(value)},`,
    ),
    "} as const;",
    "",
    "export type BreakpointName = keyof typeof breakpoints;",
    "",
  ].join("\n"),
);

const named = (tokens: CssProperty[]) =>
  tokens.map(([name, value]) => ({ name, value }));
export const tokenCatalog = {
  colors: colors.map((group) => ({ ...group, colors: named(group.colors) })),
  spacing: named(spacing),
  radii: named(radii),
  layers: named(layers),
  breakpoints: named(breakpoints),
  modalWidths: named(modalWidths),
  typography: Object.fromEntries(typography),
};
writeChanged(
  src("design-tokens.generated.json"),
  JSON.stringify(tokenCatalog, null, 2) + "\n",
);
console.log("tokens: обновлены SCSS, брейкпоинты и каталог");
