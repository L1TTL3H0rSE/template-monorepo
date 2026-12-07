import { readFileSync, realpathSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { styleTokenViolations } from "../packages/components/scripts/check-style-tokens.mts";
import { workspace } from "../packages/design-catalog/src/cli/workspace.mts";
import {
  withPublication,
  type CatalogSection,
  type DesignPublication,
} from "../packages/design-catalog/src/model.ts";
import { authoredStylesheets } from "../packages/design-catalog/src/resources.mts";
import { cssTokenViolations } from "../packages/design-catalog/src/styleTokens.mts";

export async function designTokenViolations(root: string) {
  const { project, catalog: catalogPath } = workspace(root);
  const manifest: DesignPublication = JSON.parse(
    readFileSync(join(project, "publish.json"), "utf8"),
  );
  const { catalog }: { catalog: { sections: CatalogSection[] } } = await import(
    pathToFileURL(catalogPath).href
  );
  const published = withPublication(catalog, manifest);
  const files = [
    ...manifest.catalog,
    ...Object.entries(manifest.artifacts).map(
      ([slug, artifact]) => `prototypes/${slug}/${artifact.entry}`,
    ),
    ...published.sections.flatMap((section) =>
      section.items.flatMap((item) => [
        ...Object.values(item.frames),
        ...Object.values(item.artifacts ?? {}),
      ]),
    ),
  ];
  const pages = new Set(
    files.filter(
      (file) =>
        !file.startsWith("opendesign-build/") && /\.html?$/iu.test(file),
    ),
  );
  const sourcePath = (file: string) =>
    relative(root, join(project, file)).replaceAll("\\", "/");
  const inline: string[] = [];
  const styles = authoredStylesheets(
    realpathSync(project),
    pages,
    (file) => {
      if (
        file === "design-system/tokens.css" ||
        file === "design-system/components.html"
      ) {
        return true;
      }
      const [, slug, version] =
        /^prototypes\/([\w-]+)\/(v\d+)\//u.exec(file) ?? [];
      const selected = slug && manifest.artifacts[slug]?.version;
      return !!selected && selected !== version;
    },
    (file, css) => inline.push(...cssTokenViolations(sourcePath(file), css)),
  );
  return inline.concat(
    styleTokenViolations(root, Array.from(styles, sourcePath)),
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const violations = await designTokenViolations(
    fileURLToPath(new URL("../", import.meta.url)),
  );
  if (violations.length) {
    console.error(
      "Используйте токены для цветов, радиусов, отступов и размеров шрифта.\n" +
        violations.join("\n"),
    );
    process.exitCode = 1;
  }
}
