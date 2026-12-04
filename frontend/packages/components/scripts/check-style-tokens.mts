import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { compileString } from "sass-embedded";
import { parse } from "vue/compiler-sfc";

const workspace = new URL("../../../", import.meta.url);
const loadPaths = [
  fileURLToPath(new URL("../src/assets/scss/", import.meta.url)),
];
const sourceFiles = globSync(
  [
    "applications/web/app/**/*.{vue,scss,css}",
    "packages/components/src/**/*.{vue,scss,css}",
  ],
  { cwd: fileURLToPath(workspace) },
);
const measuredProperty =
  /^(?:--[\w-]+-)?(?:padding|margin|gap|column-gap|row-gap|font-size)(?:-[\w-]+)?$/u;
const dimension =
  /(?<![\w-])-?(\d+(?:\.\d+)?|\.\d+)(?:px|rem|em|ch|ex|lh|rlh|cm|mm|in|pt|pc|[sld]?v(?:h|w|min|max|b|i))\b/giu;
const fluid =
  /clamp\(var\(--[\w-]+\),\s*[+-]?(?:\d+(?:\.\d+)?|\.\d+)[sld]?v(?:h|w|min|max|b|i),\s*var\(--[\w-]+\)\)/gu;
export function styleTokenViolations(htmlStyles: Iterable<string>) {
  const violations: string[] = [];
  for (const file of [...sourceFiles, ...htmlStyles]) {
    const url = new URL(file.replaceAll("\\", "/"), workspace);
    const source = readFileSync(url, "utf8");
    if (source.startsWith("// Сгенерировано из src/design-tokens.json.")) {
      continue;
    }
    const sfc = file.endsWith(".vue")
      ? parse(source, { filename: file })
      : undefined;
    if (sfc?.errors.length) {
      throw new Error(`${file}: ${sfc.errors.join("\n")}`);
    }
    const styles = sfc?.descriptor.styles
      .filter((style) => !style.src)
      .map((style) => ({ content: style.content, lang: style.lang })) ?? [
      { content: source, lang: file.split(".").at(-1) },
    ];
    for (const { content, lang } of styles) {
      const injectApi =
        lang === "scss" && (sfc || file.startsWith("applications"));
      const css = compileString(
        (injectApi ? '@use "api" as *;\n' : "") + content,
        {
          url,
          loadPaths,
          syntax: file.startsWith("opendesign/") ? "css" : "scss",
        },
      ).css;
      for (const [, property, value] of css
        .replace(/\/\*[\s\S]*?\*\//gu, "")
        .matchAll(/^\s*([\w-]+):\s*([^;]+);/gmu)) {
        if (
          measuredProperty.test(property!) &&
          !property!.startsWith("--type-") &&
          [...value!.replace(fluid, "").matchAll(dimension)].some(
            (match) => Number(match[1]) !== 0,
          )
        ) {
          violations.push(`${file}: ${property}: ${value}`);
        }
      }
    }
  }
  return violations;
}
