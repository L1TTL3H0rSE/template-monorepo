import { join, relative } from "node:path";

import type { TaskGoal } from "./task.mts";
import { coverage } from "../catalog/coverage.ts";
import type { CatalogState } from "../catalog/states.ts";
import { frameSources } from "../cli/used-by.mts";
import type { Workspace } from "../cli/workspace.mts";
import { matchesArtifactFixture } from "../model.ts";

const pathFrom = (root: string, file: string) =>
  relative(root, file).replaceAll("\\", "/");
export function anchor(
  app: Workspace,
  state: CatalogState,
  input: Pick<
    TaskGoal,
    "frame" | "fixture" | "variant" | "scenario" | "through"
  >,
  files: Record<string, string>,
) {
  const key = state.values.join("/");
  const meta = coverage(state);
  if (input.frame !== meta.id) {
    throw new Error("Состояние и исходники относятся к разным кадрам.");
  }
  const target = state.item.artifactTargets?.[key]?.find((item) =>
    input.variant
      ? item.id === input.variant
      : matchesArtifactFixture(state.item, input.fixture, key, item.id),
  );
  if (input.variant && !target) {
    throw new Error("Неизвестный вариант HTML.");
  }
  const scenario = state.item.scenarios?.[key]?.find(
    (item) => item.id === input.scenario,
  );
  if (
    (input.scenario && !scenario) ||
    (input.through && (!scenario || input.through > scenario.steps.length))
  ) {
    throw new Error("Сценария или шага нет у выбранного фрейма.");
  }
  if (
    input.fixture &&
    scenario?.fixture &&
    scenario.fixture !== input.fixture
  ) {
    throw new Error("Сценарий требует другую фикстуру.");
  }
  const html = matchesArtifactFixture(
    state.item,
    input.fixture,
    key,
    target?.id,
  )
    ? (target?.entry ?? meta.html)
    : undefined;
  const source = frameSources(app.root, app.id).find(
    (entry) =>
      entry.descriptor.group === state.item.group &&
      Object.hasOwn(entry.descriptor.states, input.frame.split("/").at(-1)!),
  );
  const descriptor = source?.descriptor.descriptorFile;
  const paths = {
    ...source?.paths,
    frame:
      source?.stateRenderers[input.frame.split("/").at(-1)!] ??
      source?.paths.frame,
    descriptor: descriptor && pathFrom(app.root, descriptor),
    html:
      html &&
      pathFrom(
        app.root,
        join(
          html.startsWith("design-system/")
            ? join(app.root, "opendesign")
            : app.project,
          html,
        ),
      ),
  };
  const missing = Object.values(paths).find((path) => path && !files[path]);
  if (missing) {
    throw new Error("Путь не входит в исходники приложения: " + missing);
  }
  return {
    title: state.item.title + " · " + state.title,
    paths,
    html,
    vue: meta.vue,
    scenarios: meta.scenarios,
    version: target?.version ?? meta.version,
  };
}
