import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { CatalogSection } from "../../packages/design-catalog/src/model.ts";

export function designAppFixture(
  root: string,
  id = "web",
  sections: CatalogSection[] = [{ id: "tokens", title: "Токены", items: [] }],
) {
  const source = join(root, "packages/components/src");
  mkdirSync(source, { recursive: true });
  writeFileSync(
    join(source, "design-tokens.json"),
    JSON.stringify({
      breakpoints: {
        tablet: { $value: { value: 767, unit: "px" } },
        tablet_large: { $value: { value: 1023, unit: "px" } },
      },
    }),
  );
  const app = join(root, "applications", id);
  const project = join(app, "opendesign");
  mkdirSync(project, { recursive: true });
  writeFileSync(
    join(app, "design.config.ts"),
    "export default " + JSON.stringify({ id, title: id, sections }) + ";\n",
  );
  return { app, project };
}
