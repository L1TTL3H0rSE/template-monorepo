import type { VNode } from "vue";

import { checkFigma, type FigmaReference } from "./figma.ts";
import { checkTarget, targetHref, type ArtifactTarget } from "./references.ts";
import { checkScenarios, type DesignScenario } from "./scenarios.ts";
import { isArtifactHtmlPath } from "./urls.ts";
import type { Viewports } from "./viewports.ts";
export type { Viewports, DesignScenario };
export type { ScenarioStep } from "./scenarios.ts";

export interface FramePlayground {
  instance: string;
  bindings: Record<string, unknown>;
  slots: Record<string, () => VNode | string>;
}

export interface FrameState<Props = Record<string, unknown>> {
  title: string;
  props?: Partial<Props>;
  slots?: Record<string, string>;
  renderer?: "standard" | "author";
  playgroundInstance?: string;
  gallery?: {
    prop: Extract<keyof Props, string>;
    labelProp?: Extract<keyof Props, string>;
    exclude?: readonly (string | number)[];
    order?: readonly (string | number)[];
  };
}

export interface FrameGroup {
  purpose?: "documentation";
  figma?: Record<string, FigmaReference[]>;
  source?: string;
  fixtureSource?: string;
  group: string;
  section: string;
  title: string;
  description: string;
  order: number;
  states: Record<string, string | FrameState>;
  defaults?: Record<string, unknown>;
  automatic?: boolean;
  descriptorFile?: string;
  vueExamples?: Record<string, string>;
  controls?: CatalogControl[];
  keys?: Record<string, string>;
  artifacts?: Record<string, string>;
  artifactTargets?: Record<string, ArtifactTarget[]>;
  scenarios?: Record<string, DesignScenario[]>;
  artifactScenarios?: { file: string; states: string[] };
  legacyArtifacts?: Record<string, string>;
  activeRoute?: string;
  artifactFixture?: string;
  artifactFixtures?: string[];
  artifactFixtureLabels?: Record<string, string>;
  artifactFixturePrefix?: string;
  routes?: Record<string, { state: string; fixture?: string }>;
  primitive?: string;
  width?: number;
  height?: number;
  extend?: boolean;
}

export function defineFrames<Props>() {
  return (
    descriptor: Omit<FrameGroup, "defaults" | "states"> & {
      defaults?: Partial<Props>;
      states: Record<string, string | FrameState<Props>>;
    },
  ) => descriptor;
}

export function stateUsesStandardRenderer(state: string | FrameState) {
  return typeof state !== "string" && state.renderer !== "author";
}

export function componentId(name: string) {
  return name
    .replace(/([A-Z])([A-Z][a-z])/gu, "$1-$2")
    .replace(/([a-z0-9])([A-Z])/gu, "$1-$2")
    .toLowerCase();
}
export interface CatalogControl {
  label: string;
  options: { id: string; label: string }[];
}
export interface CatalogItem {
  purpose?: "documentation";
  id: string;
  title: string;
  description: string;
  width: number;
  height: number;
  group?: string;
  primitive?: string;
  automatic?: boolean;
  playground?: Record<
    string,
    {
      values?: Record<string, unknown>;
      slots?: Record<string, string>;
      standard: boolean;
      playgroundInstance?: string;
      gallery?: FrameState["gallery"];
    }
  >;
  published?: Record<string, boolean>;
  referenceVersions?: Record<string, string>;
  figma?: Record<string, FigmaReference[]>;
  activeRoute?: string;
  artifactFixture?: string;
  artifactFixtures?: string[];
  artifactFixtureLabels?: Record<string, string>;
  artifactFixturePrefix?: string;
  controls: CatalogControl[];
  frames: Record<string, string>;
  vueExamples?: Record<string, string>;
  artifacts?: Record<string, string>;
  artifactTargets?: Record<string, ArtifactTarget[]>;
  scenarios?: Record<string, DesignScenario[]>;
  scenarioIds?: Record<string, string>;
  legacyArtifacts?: Record<string, string>;
}
export interface CatalogSection {
  id: string;
  title: string;
  items: CatalogItem[];
  links?: { title: string; href: string }[];
}
export interface DesignPublication {
  catalog: string[];
  frames?: string[];
  artifacts: Record<
    string,
    {
      entry: string;
      files: string[];
      fixtures?: string[];
      variantFiles?: string[];
      states?: Record<string, string>;
      labels?: Record<string, string>;
      title?: string;
      version?: string;
    }
  >;
}
export type { DesignConfig } from "./sections.ts";
export function legacyFrameFile(id: string) {
  return "opendesign-build/v1/" + id + ".html";
}
export function frameId(file: string) {
  return file.startsWith("opendesign-build/v1/") && file.endsWith(".html")
    ? file.slice("opendesign-build/v1/".length, -5)
    : undefined;
}
export function frameHref(file: string, projectRoot: string) {
  const id = frameId(file);
  return id
    ? new URL(
        "frame.html?" + new URLSearchParams({ frame: id }),
        document.baseURI,
      ).href
    : projectRoot + file;
}
export function artifactPreviewFile(item: CatalogItem, key: string) {
  const file = item.artifacts?.[key];
  return file && item.activeRoute ? "opendesign-build/pages/" + file : file;
}
export function matchesArtifactFixture(
  item: Pick<
    CatalogItem,
    | "artifactFixture"
    | "artifactFixtures"
    | "artifactFixturePrefix"
    | "artifactTargets"
  >,
  fixture?: string,
  key?: string,
  variant?: string,
) {
  const targets = key === undefined ? undefined : item.artifactTargets?.[key];
  if (targets) {
    const target = variant ? targets.find((t) => t.id === variant) : targets[0];
    if (!target) {
      return false;
    }
    if (fixture && target.fixtures) {
      return Object.hasOwn(target.fixtures, fixture);
    }
  }
  return (
    !fixture ||
    item.artifactFixture === fixture ||
    !!item.artifactFixtures?.includes(fixture) ||
    (!!item.artifactFixturePrefix &&
      fixture.startsWith(item.artifactFixturePrefix))
  );
}
export function artifactPreviewHref(
  item: CatalogItem,
  key: string,
  fixture?: string,
  variant?: string,
) {
  const targets = item.artifactTargets?.[key];
  if (targets) {
    if (!matchesArtifactFixture(item, fixture, key, variant)) {
      return;
    }
    const target = variant ? targets.find((t) => t.id === variant) : targets[0];
    return target && targetHref(target, fixture);
  }
  const file = artifactPreviewFile(item, key);
  const state = item.scenarioIds?.[key];
  if (!file || !state) {
    return file;
  }
  const query = new URLSearchParams({ state });
  if (fixture && matchesArtifactFixture(item, fixture)) {
    query.set("fixture", fixture);
  }
  return file + "?" + query;
}

export function frameGroupsWithExamples(
  descriptors: Record<string, FrameGroup>,
  examples: Record<string, string>,
) {
  const groups = { ...descriptors };
  for (const [file, source] of Object.entries(examples)) {
    const match = /^(.+)\.examples\/([\w-]+)\.vue$/u.exec(file);
    const path = match?.[1] + ".frames.ts";
    const state = match?.[2];
    const group = groups[path];
    if (!group || !state || !Object.hasOwn(group.states, state)) {
      throw new Error("Vue-пример без зарегистрированного состояния: " + file);
    }
    groups[path] = {
      ...group,
      vueExamples: {
        ...group.vueExamples,
        [state]: source.replaceAll("\r\n", "\n"),
      },
    };
  }
  return Object.values(groups);
}

export function assembleCatalog(
  descriptors: FrameGroup[],
  sections: CatalogSection[],
) {
  const result = sections.map((section) => ({
    ...section,
    items: [...section.items],
  }));
  const groups = new Map<string, FrameGroup>();
  const entries = descriptors
    .filter((d) => !d.extend)
    .sort((a, b) => a.order - b.order || a.group.localeCompare(b.group, "en"));
  for (const base of entries) {
    if (!/^[a-z0-9-]+(?:\/[a-z0-9-]+)+$/u.test(base.group)) {
      throw new Error("Некорректная группа: " + base.group);
    }
    if (groups.has(base.group)) {
      throw new Error(
        `Повторная группа фреймов ${base.group}: ${groups.get(base.group)?.descriptorFile ?? "?"}, ${base.descriptorFile ?? "?"}`,
      );
    }
    const group = {
      ...base,
      states: { ...base.states },
      artifacts: { ...base.artifacts },
    };
    const extensions = descriptors.filter(
      (entry) => entry.extend && entry.group === base.group,
    );
    for (const ext of extensions) {
      for (const state of Object.keys(ext.states)) {
        if (Object.hasOwn(group.states, state)) {
          throw new Error(
            `Повторный фрейм ${base.group}/${state}: ${base.descriptorFile ?? "?"}, ${ext.descriptorFile ?? "?"}`,
          );
        }
      }
      Object.assign(group.states, ext.states);
      Object.assign(group.artifacts, ext.artifacts);
    }
    groups.set(group.group, group);
    const section = result.find((s) => s.id === group.section);
    if (!section) {
      throw new Error("Неизвестный раздел: " + group.section);
    }
    const options = Object.entries(group.states).map(([id, label]) => ({
      id,
      label: typeof label === "string" ? label : label.title,
    }));
    if (!options.length) {
      throw new Error("Пустая группа: " + base.group);
    }
    const controls =
      group.controls ??
      (options.length > 1 ? [{ label: "Состояние", options }] : []);
    const key = (id: string) => group.keys?.[id] ?? (controls.length ? id : "");
    const frames: Record<string, string> = {};
    const artifacts: Record<string, string> = {};
    const scenarioIds: Record<string, string> = {};
    const vueExamples: Record<string, string> = {};
    const playground: NonNullable<CatalogItem["playground"]> = {};
    for (const descriptor of [base, ...extensions]) {
      for (const [state, source] of Object.entries(
        descriptor.vueExamples ?? {},
      )) {
        vueExamples[key(state)] = source;
      }
      for (const [id, state] of Object.entries(descriptor.states)) {
        if (typeof state === "string") {
          continue;
        }
        if (
          state.playgroundInstance !== undefined &&
          (state.renderer !== "author" ||
            !/^[a-z][\w-]*$/iu.test(state.playgroundInstance))
        ) {
          throw new Error(
            "Укажите ID экземпляра Playground только у авторского фрейма: " +
              descriptor.group +
              "/" +
              id,
          );
        }
        playground[key(id)] = {
          values: { ...base.defaults, ...descriptor.defaults, ...state.props },
          slots: state.slots,
          standard: stateUsesStandardRenderer(state),
          playgroundInstance: state.playgroundInstance,
          gallery: state.gallery,
        };
      }
    }
    for (const { id } of options) {
      if (!/^[\w-]+$/u.test(id) || Object.hasOwn(frames, key(id))) {
        throw new Error("Некорректное состояние: " + group.group + "/" + id);
      }
      const parts = key(id) ? key(id).split("/") : [];
      if (
        parts.length !== controls.length ||
        controls.some(
          (control, index) =>
            !control.options.some((option) => option.id === parts[index]),
        )
      ) {
        throw new Error("Переключатели не описывают " + group.group + "/" + id);
      }
      frames[key(id)] = legacyFrameFile(group.group + "/" + id);
    }
    for (const [id, path] of Object.entries(group.artifacts)) {
      if (!Object.hasOwn(group.states, id) || !isArtifactHtmlPath(path)) {
        throw new Error("Некорректная пара: " + group.group + "/" + id);
      }
      artifacts[key(id)] = path;
    }
    const scenarios = [base, ...extensions].flatMap(
      (description) => description.artifactScenarios ?? [],
    );
    for (const { file, states } of scenarios) {
      if (!isArtifactHtmlPath(file)) {
        throw new Error("Некорректный исходник HTML-сценариев: " + file);
      }
      for (const id of states) {
        if (
          !Object.hasOwn(group.states, id) ||
          Object.hasOwn(artifacts, key(id))
        ) {
          throw new Error(
            "Неизвестный или повторный HTML-сценарий: " +
              group.group +
              "/" +
              id,
          );
        }
        artifacts[key(id)] = file;
        scenarioIds[key(id)] = id;
      }
    }
    const artifactTargets: Record<string, ArtifactTarget[]> = {};
    for (const entry of [base, ...extensions]) {
      for (const [id, targets] of Object.entries(entry.artifactTargets ?? {})) {
        if (
          !Object.hasOwn(group.states, id) ||
          !targets.length ||
          Object.hasOwn(artifacts, key(id)) ||
          new Set(targets.map((t) => t.id)).size !== targets.length
        ) {
          throw new Error(
            "Неизвестный или повторный вариант: " + group.group + "/" + id,
          );
        }
        targets.forEach(checkTarget);
        artifactTargets[key(id)] = targets;
        artifacts[key(id)] = targets[0]!.entry;
      }
    }
    for (const [id, label] of Object.entries(
      group.artifactFixtureLabels ?? {},
    )) {
      if (
        (id !== group.artifactFixture &&
          !group.artifactFixtures?.includes(id) &&
          !Object.values(artifactTargets).some((targets) =>
            targets.some((target) => Object.hasOwn(target.fixtures ?? {}, id)),
          )) ||
        typeof label !== "string" ||
        !label.trim() ||
        label.length > 120 ||
        /[\p{Cc}]/u.test(label)
      ) {
        throw new Error(
          "Проверьте название набора данных: " + group.group + "/" + id,
        );
      }
    }
    const flows: Record<string, DesignScenario[]> = {};
    for (const descriptor of [base, ...extensions]) {
      for (const [id, flowsForState] of Object.entries(
        descriptor.scenarios ?? {},
      )) {
        if (!Object.hasOwn(group.states, id) || flows[key(id)]) {
          throw new Error("Проверьте состояние сценария " + id);
        }
        flows[key(id)] = checkScenarios(flowsForState);
      }
    }
    const figma: Record<string, FigmaReference[]> = {};
    for (const entry of [base, ...extensions]) {
      for (const [id, refs] of Object.entries(entry.figma ?? {})) {
        if (
          !Object.hasOwn(group.states, id) ||
          figma[key(id)] ||
          !refs.length ||
          refs.filter((ref) => ref.approval).length > 1 ||
          new Set(
            refs.map((ref) =>
              JSON.stringify([ref.file, ref.node, ref.variant, ref.revision]),
            ),
          ).size !== refs.length
        ) {
          throw new Error("Проверьте состояние Figma " + id);
        }
        figma[key(id)] = refs.map(checkFigma);
      }
    }
    section.items.push({
      figma: Object.keys(figma).length ? figma : undefined,
      scenarios: Object.keys(flows).length ? flows : undefined,
      artifactTargets: Object.keys(artifactTargets).length
        ? artifactTargets
        : undefined,
      id: group.group.split("/").at(-1)!,
      group: group.group,
      purpose: group.purpose,
      title: group.title,
      description: group.description,
      width: group.width ?? 620,
      height: group.height ?? 360,
      controls,
      frames,
      vueExamples: Object.keys(vueExamples).length ? vueExamples : undefined,
      playground: Object.keys(playground).length ? playground : undefined,
      automatic: group.automatic,
      artifacts,
      scenarioIds,
      legacyArtifacts: Object.fromEntries(
        Object.entries(group.legacyArtifacts ?? {}).map(([id, path]) => {
          if (!Object.hasOwn(group.states, id)) {
            throw new Error("Неизвестное состояние прежнего макета: " + id);
          }
          return [key(id), path];
        }),
      ),
      primitive: group.primitive,
      activeRoute: group.activeRoute,
      artifactFixture: group.artifactFixture,
      artifactFixtures: group.artifactFixtures,
      artifactFixtureLabels: group.artifactFixtureLabels,
      artifactFixturePrefix: group.artifactFixturePrefix,
    });
  }
  for (const entry of descriptors) {
    if (!groups.has(entry.group)) {
      throw new Error("Неизвестная группа расширения: " + entry.group);
    }
  }
  registeredRoutes(descriptors);
  validateCatalogLinks(result, descriptors);
  return { sections: result };
}

export function validateCatalogLinks(
  sections: CatalogSection[],
  descriptors: FrameGroup[] = [],
) {
  const targets = new Map<string, { item: CatalogItem; key: string }>();
  const errors: string[] = [];
  for (const section of sections) {
    for (const item of section.items) {
      for (const [key, file] of Object.entries(item.frames)) {
        const id = frameId(file);
        if (id) {
          if (targets.has(id)) {
            errors.push("Повторная цель " + id);
          }
          targets.set(id, { item, key });
        }
      }
    }
  }
  for (const [id, { item, key }] of targets) {
    for (const scenario of item.scenarios?.[key] ?? []) {
      const owner = descriptors.find(
        (d) => d.group === item.group && d.scenarios?.[id.split("/").at(-1)!],
      );
      const name = [owner?.descriptorFile, id, scenario.id]
        .filter(Boolean)
        .join(" → ");
      if (
        scenario.htmlReplay &&
        (!item.artifacts?.[key] ||
          !matchesArtifactFixture(item, scenario.fixture, key))
      ) {
        errors.push(name + " → нет исходного HTML для воспроизведения");
      }
      for (const [index, step] of scenario.steps.entries()) {
        if (!step.htmlFrame) {
          continue;
        }
        const target = targets.get(step.htmlFrame);
        const fixture = step.htmlFixture ?? scenario.fixture;
        if (
          !target?.item.artifacts?.[target.key] ||
          (step.htmlVariant &&
            !target.item.artifactTargets?.[target.key]?.some(
              (t) => t.id === step.htmlVariant,
            )) ||
          !matchesArtifactFixture(
            target.item,
            fixture,
            target.key,
            step.htmlVariant,
          )
        ) {
          errors.push(
            [
              name,
              "шаг " + (index + 1),
              step.htmlFrame,
              step.htmlVariant,
              fixture,
            ]
              .filter(Boolean)
              .join(" → "),
          );
        }
      }
    }
  }
  for (const descriptor of descriptors) {
    for (const [route, destination] of Object.entries(
      descriptor.routes ?? {},
    )) {
      const id = descriptor.group + "/" + destination.state;
      const target = targets.get(id);
      if (
        !target ||
        (target.item.artifacts?.[target.key] &&
          !matchesArtifactFixture(target.item, destination.fixture, target.key))
      ) {
        errors.push(
          [descriptor.descriptorFile, route, id, destination.fixture]
            .filter(Boolean)
            .join(" → "),
        );
      }
    }
  }
  if (errors.length) {
    throw new Error("Неразрешённые связи каталога:\n" + errors.join("\n"));
  }
}
export function catalogUses(
  catalog: { sections: CatalogSection[] },
  file: string,
) {
  return catalog.sections.some((section) =>
    section.items.some(
      (item) =>
        Object.values(item.frames).includes(file) ||
        Object.values(item.artifacts ?? {}).includes(file) ||
        Object.values(item.legacyArtifacts ?? {}).includes(file),
    ),
  );
}
export function withPublication<
  T extends { sections: CatalogSection[]; viewports?: Viewports },
>(
  catalog: T,
  publication: DesignPublication,
  publishedOnly = false,
  localFiles: string[] = [],
) {
  const files = new Set(publication.catalog);
  const frames = new Set(publication.frames);
  if (frames.size) {
    const declared = new Set(
      catalog.sections.flatMap((section) =>
        section.items.flatMap((item) =>
          Object.values(item.frames).map(frameId),
        ),
      ),
    );
    const missing = [...frames].filter((frame) => !declared.has(frame));
    if (missing.length) {
      throw new Error(
        "В publish.json указаны неизвестные состояния Vue: " +
          missing.join(", "),
      );
    }
  }
  for (const [slug, artifact] of Object.entries(publication.artifacts)) {
    for (const file of [
      artifact.entry,
      ...artifact.files,
      ...(artifact.variantFiles ?? []),
    ]) {
      files.add(`prototypes/${slug}/${file}`);
    }
  }
  const prototypes: CatalogItem[] = [];
  for (const [slug, artifact] of Object.entries(publication.artifacts)) {
    const file = "prototypes/" + slug + "/" + artifact.entry;
    if (artifact.title && !catalogUses(catalog, file)) {
      const states = Object.entries(artifact.states ?? {});
      for (const [id, path] of states) {
        if (
          !/^[a-z0-9][a-z0-9-]*$/u.test(id) ||
          ![
            artifact.entry,
            ...artifact.files,
            ...(artifact.variantFiles ?? []),
          ].includes(path) ||
          !isArtifactHtmlPath("prototypes/" + slug + "/" + path)
        ) {
          throw new Error("Не опубликован HTML состояния " + slug + "/" + id);
        }
      }
      prototypes.push({
        id: "published/" + slug,
        title: artifact.title,
        description: "",
        width: 1000,
        height: 630,
        controls: states.length
          ? [
              {
                label: "Состояние",
                options: states.map(([id]) => ({
                  id,
                  label: artifact.labels?.[id] ?? id,
                })),
              },
            ]
          : [],
        frames: states.length
          ? Object.fromEntries(
              states.map(([id, path]) => [
                id,
                "prototypes/" + slug + "/" + path,
              ]),
            )
          : { "": file },
      });
    }
  }
  if (!publishedOnly) {
    for (const file of localFiles) {
      if (
        !file.startsWith("prototypes/") ||
        !isArtifactHtmlPath(file) ||
        files.has(file) ||
        catalogUses(catalog, file)
      ) {
        continue;
      }
      prototypes.push({
        id: "draft/" + file,
        title: file.slice("prototypes/".length),
        description: "Черновик · доступен только в локальной витрине",
        width: 1000,
        height: 630,
        controls: [],
        frames: { "": file },
      });
    }
  }
  return {
    ...catalog,
    sections: catalog.sections.map((section) => ({
      ...section,
      items: [
        ...section.items,
        ...(section.id === "prototypes" ? prototypes : []),
      ].flatMap((item) => {
        const published = Object.fromEntries(
          Object.entries(item.frames).map(([key, file]) => [
            key,
            frames.has(frameId(file) ?? "") ||
              files.has(item.artifacts?.[key] ?? file),
          ]),
        );
        if (publishedOnly && !Object.values(published).includes(true)) {
          return [];
        }
        const keep = ([key]: [string, unknown]) => published[key];
        const filterStates = <T>(states?: Record<string, T>) =>
          states && Object.fromEntries(Object.entries(states).filter(keep));
        if (publishedOnly) {
          const visible = filterStates(item.frames)!;
          item = {
            ...item,
            frames: visible,
            figma:
              item.figma &&
              Object.fromEntries(
                Object.entries(item.figma)
                  .filter(keep)
                  .map(([key, refs]) => [
                    key,
                    refs.filter(
                      (ref) => ref.snapshot && files.has(ref.snapshot),
                    ),
                  ]),
              ),
            artifacts: filterStates(item.artifacts),
            artifactTargets: filterStates(item.artifactTargets),
            // Локальные подписи могут содержать имена из данных разработчика.
            artifactFixtureLabels: undefined,
            scenarios: undefined,
            scenarioIds: filterStates(item.scenarioIds),
            legacyArtifacts: filterStates(item.legacyArtifacts),
            vueExamples: filterStates(item.vueExamples),
            playground: filterStates(item.playground),
            controls: item.controls.map((control, index) => ({
              ...control,
              options: control.options.filter(({ id }) =>
                Object.keys(visible).some(
                  (key) => key.split("/")[index] === id,
                ),
              ),
            })),
          };
        }
        const referenceVersions: Record<string, string> = {};
        for (const file of [
          ...Object.values(item.artifacts ?? {}),
          ...Object.values(item.frames),
        ]) {
          const [folder, slug] = file.split("/");
          const version =
            folder === "prototypes" &&
            slug &&
            publication.artifacts[slug]?.version;
          if (version) {
            referenceVersions[file] = version;
          }
        }
        return [
          {
            ...item,
            referenceVersions,
            published: publishedOnly ? filterStates(published) : published,
          },
        ];
      }),
    })),
  };
}

export function catalogData(
  catalog: { sections: CatalogSection[] },
  manifest: DesignPublication,
  editable: boolean,
  feedbackBase?: string,
  publishedOnly = false,
) {
  return serializeCatalog(
    withPublication(catalog, manifest, publishedOnly),
    editable,
    feedbackBase,
  );
}

export function serializeCatalog(
  catalog: { sections: CatalogSection[] },
  editable: boolean,
  feedbackBase?: string,
) {
  return (
    "window.openDesignCatalog = " +
    JSON.stringify({
      ...catalog,
      editable,
      feedbackBase,
    }) +
    ";\n"
  );
}

export function registeredRoutes(descriptors: FrameGroup[]) {
  const routes = new Map<string, { frame: string; fixture?: string }>();
  for (const descriptor of descriptors) {
    for (const [route, target] of Object.entries(descriptor.routes ?? {})) {
      if (
        !/^\/(?!\/)[^?#\\\s]*$/u.test(route) ||
        routes.has(route) ||
        !Object.hasOwn(descriptor.states, target.state)
      ) {
        throw new Error("Некорректный маршрут: " + route);
      }
      routes.set(route, {
        frame: descriptor.group + "/" + target.state,
        fixture: target.fixture,
      });
    }
  }
  return routes;
}
