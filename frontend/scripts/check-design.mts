import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  publicationCatalog,
  type DesignPublication,
} from "../applications/web/design/catalog.ts";
import { styleTokenViolations } from "../packages/components/scripts/check-style-tokens.mts";
import { authoredStylesheets } from "../packages/design-catalog/src/resources.mts";
import { cssTokenViolations } from "../packages/design-catalog/src/styleTokens.mts";

const project = new URL("../opendesign/", import.meta.url);
const manifest: DesignPublication = JSON.parse(
  readFileSync(new URL("publish.json", project), "utf8"),
);
const catalog = publicationCatalog(manifest);
const files = [
  ...manifest.catalog,
  ...Object.entries(manifest.artifacts).map(
    ([slug, artifact]) => `prototypes/${slug}/${artifact.entry}`,
  ),
  ...catalog.sections.flatMap((section) =>
    section.items.flatMap((item) => [
      ...Object.values(item.frames),
      ...Object.values(item.artifacts ?? {}),
    ]),
  ),
];
const pages = new Set(
  files.filter(
    (file) => !file.startsWith("opendesign-build/") && /\.html?$/iu.test(file),
  ),
);
const inline: string[] = [];
const styles = authoredStylesheets(
  realpathSync(fileURLToPath(project)),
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
  (file, css) => inline.push(...cssTokenViolations("opendesign/" + file, css)),
);
const violations = inline.concat(
  styleTokenViolations(Array.from(styles, (file) => "opendesign/" + file)),
);
if (violations.length) {
  console.error(
    "Используйте токены для цветов, радиусов, отступов и размеров шрифта.\n" +
      violations.join("\n"),
  );
  process.exitCode = 1;
}
