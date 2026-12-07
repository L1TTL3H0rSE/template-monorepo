import { isArtifactHtmlPath } from "./urls.ts";

export interface FrameGroup {
  source?: string;
  fixtureSource?: string;
  group: string;
  section: string;
  title: string;
  description: string;
  order: number;
  states: Record<string, string>;
  vueExamples?: Record<string, string>;
  controls?: CatalogControl[];
  keys?: Record<string, string>;
  artifacts?: Record<string, string>;
  artifactScenarios?: { file: string; states: string[] };
  legacyArtifacts?: Record<string, string>;
  activeRoute?: string;
  artifactFixture?: string;
  artifactFixtures?: string[];
  artifactFixturePrefix?: string;
  routes?: Record<string, { state: string; fixture?: string }>;
  primitive?: string;
  width?: number;
  height?: number;
  extend?: boolean;
}
export interface CatalogControl {
  label: string;
  options: { id: string; label: string }[];
}
export interface CatalogItem {
  id: string;
  title: string;
  description: string;
  width: number;
  height: number;
  group?: string;
  primitive?: string;
  referenceVersions?: Record<string, string>;
  activeRoute?: string;
  artifactFixture?: string;
  artifactFixtures?: string[];
  artifactFixturePrefix?: string;
  controls: CatalogControl[];
  frames: Record<string, string>;
  vueExamples?: Record<string, string>;
  artifacts?: Record<string, string>;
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
  artifacts: Record<
    string,
    {
      entry: string;
      files: string[];
      variantFiles?: string[];
      states?: Record<string, string>;
      labels?: Record<string, string>;
      title?: string;
      version?: string;
    }
  >;
}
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
    "artifactFixture" | "artifactFixtures" | "artifactFixturePrefix"
  >,
  fixture?: string,
) {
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
) {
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
      throw new Error("Повторная группа фреймов: " + base.group);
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
          throw new Error("Повторный фрейм: " + base.group + "/" + state);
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
      label,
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
    for (const descriptor of [base, ...extensions]) {
      for (const [state, source] of Object.entries(
        descriptor.vueExamples ?? {},
      )) {
        vueExamples[key(state)] = source;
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
    if (scenarios.length) {
      for (const id of Object.keys(group.states)) {
        if (!Object.hasOwn(artifacts, key(id))) {
          throw new Error(
            "Нет HTML-макета для состояния " + group.group + "/" + id,
          );
        }
      }
    }
    section.items.push({
      id: group.group.split("/").at(-1)!,
      group: group.group,
      title: group.title,
      description: group.description,
      width: group.width ?? 620,
      height: group.height ?? 360,
      controls,
      frames,
      vueExamples: Object.keys(vueExamples).length ? vueExamples : undefined,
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
      artifactFixturePrefix: group.artifactFixturePrefix,
    });
  }
  for (const entry of descriptors) {
    if (!groups.has(entry.group)) {
      throw new Error("Неизвестная группа расширения: " + entry.group);
    }
  }
  registeredRoutes(descriptors);
  return { sections: result };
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
export function withPublication(
  catalog: { sections: CatalogSection[] },
  publication: DesignPublication,
) {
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
  return {
    sections: catalog.sections.map((section) => ({
      ...section,
      items: [
        ...section.items,
        ...(section.id === "prototypes" ? prototypes : []),
      ].map((item) => {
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
        return { ...item, referenceVersions };
      }),
    })),
  };
}

export function catalogData(
  catalog: { sections: CatalogSection[] },
  manifest: DesignPublication,
  editable: boolean,
  feedbackBase?: string,
) {
  return (
    "window.openDesignCatalog = " +
    JSON.stringify({
      ...withPublication(catalog, manifest),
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
