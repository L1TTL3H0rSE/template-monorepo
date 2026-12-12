import { existsSync, globSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { catalogStates } from "../catalog/states.ts";
import { changedFrames } from "../cli/impact.mts";
import { appIds } from "../cli/workspace.mts";
import { loadCatalog, projectView } from "../project-catalog.mts";
import { sourceFile } from "../resources.mts";
import { componentsPath } from "../workspace-config.mts";

export function tokenConsumers(
  root: string,
  app: string,
  name: string | string[],
) {
  const keys = new Set(typeof name === "string" ? [name] : name);
  if (
    !keys.size ||
    [...keys].some((key) => !/^[a-z][a-z0-9-]{0,100}$/u.test(key))
  ) {
    throw new Error("Укажите имя токена без --");
  }
  const states = catalogStates(projectView(loadCatalog(root, app)).sections);
  const uses = (file: string) => {
    const text = readFileSync(sourceFile(root, file), "utf8");
    for (const match of text.matchAll(
      /\bvar\(\s*--([a-z][a-z0-9-]*)\s*[,)]/gu,
    )) {
      if (keys.has(match[1]!)) {
        return true;
      }
    }
    return false;
  };
  const files = globSync(
    [
      componentsPath(root) + "/{src,design}/**/*.{vue,css,scss,ts}",
      "applications/*/{screens,app,design,opendesign/prototypes}/**/*.{vue,css,scss,ts,html,js}",
      "opendesign/{design-system/frames,prototypes}/**/*.{html,css,js}",
    ],
    { cwd: root },
  );
  const direct = files
    .map((file) => file.replaceAll("\\", "/"))
    .filter(uses)
    .sort();
  // Общая таблица стилей связывает примитивы со всеми HTML, которые
  // её подключают. Это область перепроверки, а не доказательство видимости.
  const styles = "opendesign/design-system/tokens.css";
  const shared = existsSync(join(root, styles)) && uses(styles);
  const changes = shared
    ? [
        ...direct,
        styles,
        ...(app === "components" ? [] : ["applications/" + app + "/" + styles]),
      ]
    : direct;
  const impacted = changes.length
    ? changedFrames(root, app, states, changes)
    : [];
  const applications = appIds(root).filter(
    (id) =>
      shared ||
      direct.some(
        (file) =>
          !file.startsWith("applications/") ||
          file.startsWith("applications/" + id + "/"),
      ),
  );
  const html = impacted
    .filter(
      ({ linked, expanded, artifact, id }) =>
        linked.length || (expanded && (artifact || id.endsWith(".html"))),
    )
    .map(({ id }) => id);
  const vue = impacted
    .filter(
      ({ paths, expanded, id }) =>
        paths.length || (expanded && !id.endsWith(".html")),
    )
    .map(({ id }) => id);
  return {
    direct,
    applications,
    html,
    vue,
    frames: impacted.map(({ id }) => id),
    expanded: shared || impacted.some((frame) => !!frame.expanded),
  };
}
