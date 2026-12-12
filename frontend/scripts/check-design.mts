import { realpathSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { styleTokenViolations } from "../packages/design-catalog/src/check-style-tokens.mts";
import { prepareDesign } from "../packages/design-catalog/src/cli/prepare.mts";
import { appIds } from "../packages/design-catalog/src/cli/workspace.mts";
import { withPublication } from "../packages/design-catalog/src/model.ts";
import { loadCatalog } from "../packages/design-catalog/src/project-catalog.mts";
import { authoredStylesheets } from "../packages/design-catalog/src/resources.mts";
import { cssTokenViolations } from "../packages/design-catalog/src/styleTokens.mts";

export async function designTokenViolations(root: string, id?: string) {
  const {
    project,
    id: selected,
    publication: manifest,
    catalog,
  } = loadCatalog(root, id);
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
    styleTokenViolations(root, Array.from(styles, sourcePath), selected),
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const { values } = parseArgs({
    options: { app: { type: "string", multiple: true } },
  });
  if (values.app && values.app.length > 1) {
    throw new Error("Укажите одно значение --app");
  }
  const selected = values.app?.[0] ?? process.env.DESIGN_APP;
  const ids =
    selected !== undefined ? [selected] : [...appIds(root), "components"];
  for (const id of ids) {
    await prepareDesign(root, id, false, true);
  }
  const violations = [
    ...new Set(
      (
        await Promise.all(ids.map((id) => designTokenViolations(root, id)))
      ).flat(),
    ),
  ];
  if (violations.length) {
    console.error(
      "Используйте токены для цветов, радиусов, отступов и размеров шрифта.\n" +
        violations.join("\n"),
    );
    process.exitCode = 1;
  }
}
