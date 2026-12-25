import { globSync, readFileSync } from "node:fs";
import { SourceMap } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { compileString } from "sass-embedded";
import { parse } from "vue/compiler-sfc";

import { cssTokenViolations } from "./styleTokens.mts";
import { componentsPath } from "./workspace-config.mts";

const workspace = fileURLToPath(new URL("../../../", import.meta.url));
export function fileTokenViolations(
  file: string,
  source: string,
  root = workspace,
  library = componentsPath(root),
) {
  const url = pathToFileURL(resolve(root, file));
  if (
    source.startsWith("// Сгенерировано из src/design-tokens.json.") ||
    url.pathname.endsWith("/src/assets/scss/effects.scss")
  ) {
    return [];
  }
  const sfc = file.endsWith(".vue")
    ? parse(source, { filename: file })
    : undefined;
  if (sfc?.errors.length) {
    throw new Error(`${file}: ${sfc.errors.join("\n")}`);
  }
  const styles = sfc?.descriptor.styles.filter((style) => !style.src) ?? [
    { content: source, lang: file.split(".").at(-1) },
  ];
  return styles.flatMap(({ content, lang }) => {
    if (lang !== "scss") {
      return cssTokenViolations(file, content);
    }
    const injectApi = sfc || file.startsWith("applications");
    const scss = (injectApi ? '@use "api" as *;\n' : "") + content;
    const result = compileString(scss, {
      url,
      loadPaths: [resolve(root, library, "src/assets/scss")],
      sourceMap: true,
    });
    // Импортированные определения токенов проверяются в собственных исходниках.
    const map = new SourceMap({
      ...result.sourceMap!,
      version: Number(result.sourceMap!.version),
      file,
      sourcesContent: [],
      sourceRoot: "",
    });
    const starts = [
      0,
      ...Array.from(scss.matchAll(/\n/gu), (match) => match.index + 1),
    ];
    return cssTokenViolations(file, result.css, (line, column) => {
      const origin = map.findOrigin(line, column);
      if (!("fileName" in origin) || origin.fileName !== url.href) {
        return false;
      }
      const offset = starts[origin.lineNumber - 1]! + origin.columnNumber - 1;
      // Sass раскрывает $radius-* в число. Разрешаем исходную ссылку, в том числе в shorthand.
      const sassRadius =
        /^[\w-]*radius\s*:\s*(?:(?:#\{)?\$radius-[\w-]+\}?|var\(--[\w-]+\)|0|[\s/])+\s*(?:;|\})/u;
      return !sassRadius.test(scss.slice(offset));
    });
  });
}

export function styleTokenViolations(
  root: string,
  htmlStyles: Iterable<string>,
  app = "*",
) {
  const library = componentsPath(root);
  const sourceFiles = globSync(
    [
      "applications/" + app + "/{app,screens,design}/**/*.{vue,scss,css}",
      library + "/{src,design}/**/*.{vue,scss,css}",
      library + "/scripts/design-system/**/*.scss",
    ],
    { cwd: root },
  );
  return [...sourceFiles, ...htmlStyles].flatMap((file) => {
    const path = file.replaceAll("\\", "/");
    return fileTokenViolations(
      path,
      readFileSync(resolve(root, path), "utf8"),
      root,
      library,
    );
  });
}
