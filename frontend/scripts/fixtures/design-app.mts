import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { CatalogSection } from "../../packages/design-catalog/src/model.ts";

export function designAppFixture(
  root: string,
  id = "web",
  sections: CatalogSection[] = [{ id: "tokens", title: "Токены", items: [] }],
) {
  const app = join(root, "applications", id);
  const project = join(app, "opendesign");
  mkdirSync(project, { recursive: true });
  writeFileSync(
    join(app, "design.config.ts"),
    "export default " + JSON.stringify({ id, title: id, sections }) + ";\n",
  );
  return { app, project };
}
