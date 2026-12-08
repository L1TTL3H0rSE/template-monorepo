import { existsSync, globSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { parentPort, workerData } from "node:worker_threads";

import { parse, serialize, type DefaultTreeAdapterTypes } from "parse5";

import { changedFrames } from "./impact.mts";
import { usageIndex, frameSources } from "./used-by.mts";
import { workspace, appIds } from "./workspace.mts";
import { coverage } from "../catalog/coverage.ts";
import { reviewResults } from "../catalog/reviewResults.ts";
import { catalogStates, type CatalogState } from "../catalog/states.ts";
import { frameId, withPublication, type DesignPublication } from "../model.ts";
import type { ComponentContract } from "../playground.ts";
import { projectCatalog } from "../project-catalog.mts";
import { sourceFile } from "../resources.mts";
import { isArtifactHtmlPath } from "../urls.ts";
import { resolveSize } from "../viewports.ts";

export type Kind = "component" | "screen" | "state" | "token" | "prototype";
export const designStatuses = [
  "draft",
  "without-html",
  "without-states",
  "without-vue",
  "stale-contract",
  "a11y-errors",
] as const;
type Status = (typeof designStatuses)[number];
export type Lookup =
  | { changed: string[]; allApps: boolean; report?: string }
  | {
      id: string;
      usages?: boolean;
      allApps?: boolean;
      device?: string;
      variant?: string;
      fixture?: string;
      render?: boolean;
    }
  | { query: string; kind?: Kind; status?: Status; limit: number };
type Token = { name: string; value: string };
type DesignSystem = {
  components: (ComponentContract & { diagnostics?: string[] })[];
  tokens: Record<
    string,
    | Token[]
    | { label: string; colors: Token[] }[]
    | Record<string, Record<string, string>>
  >;
};
type Entry = {
  id: string;
  kind: Kind;
  title: string;
  url?: string;
  statuses?: Status[];
};
type RecordEntry = { summary: Entry; terms: string; detail: () => object };

function artifactSample(
  project: string,
  state: CatalogState,
  file = state.artifact,
) {
  if (!file) {
    return {};
  }
  const scenario = state.item.scenarioIds?.[state.values.join("/")];
  const source = readFileSync(sourceFile(project, file), "utf8");
  let html = source;
  let extracted = false;
  if (scenario) {
    const nodes: DefaultTreeAdapterTypes.ChildNode[] = [
      ...parse(source).childNodes,
    ];
    for (const node of nodes) {
      if (
        "content" in node &&
        node.attrs.some(
          (attr) => attr.name === "data-state" && attr.value === scenario,
        )
      ) {
        html = serialize(node.content);
        extracted = true;
        break;
      }
      if ("childNodes" in node) {
        nodes.push(...node.childNodes);
      }
    }
  }
  return {
    artifact: file,
    sourceKind: extracted ? "state-template" : "document-source",
    variants: state.item.artifactTargets?.[state.values.join("/")],
    scenario,
    html: html.slice(0, 6000),
    truncated: html.length > 6000,
  };
}

function lookup(
  root: string,
  base: string | undefined,
  request: Lookup,
  publishedOnly: boolean,
  a11yErrors: string[] = [],
) {
  const app = workspace(root);
  const project = realpathSync(app.project);
  const common = realpathSync(join(root, "opendesign"));
  const ownerOf = (file?: string) =>
    file?.startsWith("design-system/") ? common : project;
  const localContracts = join(root, ".cache/design-system.catalog.json");
  const system: DesignSystem = JSON.parse(
    readFileSync(
      !publishedOnly && existsSync(localContracts)
        ? localContracts
        : join(common, "design-system/catalog.json"),
      "utf8",
    ),
  );
  const publication: DesignPublication = JSON.parse(
    readFileSync(join(project, "publish.json"), "utf8"),
  );
  const catalog = projectCatalog(root);
  const { viewports } = catalog;
  const device = "id" in request ? request.device : undefined;
  if (device && !resolveSize(viewports, device)) {
    throw new Error("Неизвестный размер: " + device);
  }
  const states = catalogStates(
    withPublication(catalog, publication, publishedOnly).sections,
  );
  const sources = frameSources(root, app.id);
  const availableFrames = new Set(
    sources.flatMap(({ descriptor, stateRenderers }) =>
      Object.keys(stateRenderers).map((id) => descriptor.group + "/" + id),
    ),
  );
  const entries: RecordEntry[] = [];
  function add(summary: Entry, terms: string, detail: () => object) {
    entries.push({
      summary,
      terms: [summary.id, summary.title, terms].join(" ").toLowerCase(),
      detail,
    });
  }
  function urlFor(id: string, compare = false) {
    if (!base) {
      return;
    }
    const url = new URL(base);
    const hash = new URLSearchParams({ frame: id });
    if (device) {
      hash.set("device", device);
    }
    if ("id" in request && id === request.id) {
      if (request.variant) {
        hash.set("variant", request.variant);
      }
      if (request.fixture) {
        hash.set("fixture", request.fixture);
      }
    }
    if (compare) {
      hash.set("compare", "1");
    }
    url.hash = hash.toString();
    return url.href;
  }

  if ("changed" in request) {
    const selected = workspace(root).id;
    const site = join(root, "dist/design", selected);
    const reviews = request.report
      ? reviewResults(
          JSON.parse(
            readFileSync(
              sourceFile(site, "reviews/" + request.report + ".json"),
              "utf8",
            ),
          ),
          selected,
          JSON.parse(readFileSync(sourceFile(site, "revisions.json"), "utf8"))
            .latest,
        )
      : undefined;
    const ids = request.allApps && !publishedOnly ? appIds(root) : [selected];
    return {
      results: ids.flatMap((app) => {
        const entries =
          app === selected
            ? states
            : catalogStates(projectCatalog(root, app).sections);
        const inventory = new Map(
          entries.map((state) => {
            const row = coverage(state);
            return [row.id, row];
          }),
        );
        return changedFrames(root, app, entries, request.changed).map(
          (row) => ({
            ...row,
            coverage: inventory.get(row.id),
            reviews:
              app === selected
                ? reviews?.filter((result) => result.id === row.id)
                : undefined,
            url: app === selected ? urlFor(row.id, !!row.artifact) : undefined,
          }),
        );
      }),
    };
  }
  const groups = new Set<string>();
  const guides = new Set<string>();
  for (const state of states) {
    const { item, section } = state;
    if (section.id === "prototypes" && isArtifactHtmlPath(state.file)) {
      const title = state.values.length
        ? item.title + " · " + state.title
        : item.title;
      add(
        {
          id: state.file,
          kind: "prototype",
          title,
          url: urlFor(state.file),
          statuses: ["without-vue"],
        },
        [item.id, item.description, section.title].join(" "),
        () => ({
          description: item.description,
          ...artifactSample(ownerOf(state.file), state, state.file),
        }),
      );
      continue;
    }
    const id = frameId(state.file);
    if (!id || !item.group) {
      continue;
    }
    if (section.id === "tokens") {
      guides.add(id);
    }
    if (section.id !== "components" && section.id !== "screens") {
      continue;
    }
    const contract = system.components.find(
      (component) => component.name === item.primitive,
    );
    const statusesFor = (selected: CatalogState[]): Status[] => {
      const statuses: Status[] = [];
      if (
        selected.some((candidate) =>
          a11yErrors.includes(frameId(candidate.file) ?? candidate.file),
        )
      ) {
        statuses.push("a11y-errors");
      }
      if (
        selected.every(
          (candidate) => !item.published?.[candidate.values.join("/")],
        )
      ) {
        statuses.push("draft");
      }
      if (selected.every((candidate) => !candidate.artifact)) {
        statuses.push("without-html");
      }
      if (
        selected.every(
          (candidate) => !availableFrames.has(frameId(candidate.file) ?? ""),
        )
      ) {
        statuses.push("without-vue");
      }
      if (item.automatic) {
        statuses.push("without-states");
      }
      if (contract?.diagnostics?.length) {
        statuses.push("stale-contract");
      }
      return statuses;
    };
    const url = urlFor(id, !!state.artifact);
    const terms = [item.title, item.description, item.primitive ?? ""].join(
      " ",
    );
    if (!groups.has(item.group)) {
      groups.add(item.group);
      const groupStates = states.filter((s) => s.item === item);
      add(
        {
          id: item.group,
          kind: section.id === "components" ? "component" : "screen",
          title: item.title,
          url,
          statuses: statusesFor(groupStates),
        },
        terms,
        () => ({
          description: item.description,
          contract,
          states: groupStates.map((s) => ({
            id: frameId(s.file),
            title: s.title,
          })),
          ...artifactSample(ownerOf(state.artifact), state),
        }),
      );
    }
    add(
      {
        id,
        kind: "state",
        title: state.title,
        url,
        statuses: statusesFor([state]),
      },
      terms,
      () => ({
        group: item.group,
        coverage: coverage(state),
        figma: item.figma?.[state.values.join("/")],
        scenarios: item.scenarios?.[state.values.join("/")],
        component: item.primitive,
        vueExample: item.vueExamples?.[state.values.join("/")],
        ...artifactSample(
          ownerOf(state.artifact),
          state,
          "id" in request && request.variant && request.id === id
            ? state.item.artifactTargets?.[state.values.join("/")]?.find(
                (t) => t.id === request.variant,
              )?.entry
            : state.artifact,
        ),
      }),
    );
  }

  if (!publishedOnly) {
    const known = new Set(publication.catalog);
    for (const [slug, artifact] of Object.entries(publication.artifacts)) {
      for (const file of [
        artifact.entry,
        ...artifact.files,
        ...(artifact.variantFiles ?? []),
      ]) {
        known.add(`prototypes/${slug}/${file}`);
      }
    }
    for (const file of globSync("prototypes/**/*.html", { cwd: project })) {
      const path = file.replaceAll("\\", "/");
      if (!isArtifactHtmlPath(path) || known.has(path)) {
        continue;
      }
      const url =
        base &&
        new URL(
          "__design__/" + path.split("/").map(encodeURIComponent).join("/"),
          base,
        ).href;
      add(
        {
          id: path,
          kind: "prototype",
          title: path.slice("prototypes/".length),
          url,
          statuses: ["draft", "without-vue"],
        },
        "",
        () => {
          const html = readFileSync(sourceFile(project, path), "utf8");
          return {
            artifact: path,
            html: html.slice(0, 6000),
            truncated: html.length > 6000,
          };
        },
      );
    }
  }

  function addToken(
    name: string,
    value: string | Record<string, string>,
    group: string,
    guide: string,
  ) {
    const frame = "foundations/tokens/" + guide;
    add(
      {
        id: "tokens/" + name,
        title: name,
        kind: "token",
        url: guides.has(frame) ? urlFor(frame) : undefined,
      },
      group,
      () => ({ value, group }),
    );
  }
  for (const [group, tokens] of Object.entries(system.tokens)) {
    if (Array.isArray(tokens)) {
      for (const token of tokens) {
        if ("colors" in token) {
          for (const color of token.colors) {
            addToken(color.name, color.value, token.label, "colors");
          }
        } else {
          addToken(token.name, token.value, group, "spacings");
        }
      }
    } else {
      for (const [role, properties] of Object.entries(tokens)) {
        addToken("typography/" + role, properties, group, "typography");
        for (const [property, value] of Object.entries(properties)) {
          addToken("type-" + role + "-" + property, value, group, "typography");
        }
      }
    }
  }

  if ("id" in request) {
    const entry = entries.find((record) => record.summary.id === request.id);
    if (!entry) {
      throw new Error("Запись каталога не найдена: " + request.id);
    }
    if (entry.summary.kind === "component") {
      const owner = states.find((state) => state.item.group === request.id)!;
      const used_by = usageIndex(
        root,
        owner.item,
        states,
        request.allApps && owner.item.primitive ? undefined : app.id,
      );
      return request.usages
        ? { ...entry.summary, used_by }
        : { ...entry.summary, viewports, ...entry.detail(), used_by };
    }
    if (request.usages) {
      throw new Error(
        "Для used_by нужен ID группы компонентов из search_design.",
      );
    }
    if (
      request.variant &&
      !states.some(
        (s) =>
          frameId(s.file) === request.id &&
          s.item.artifactTargets?.[s.values.join("/")]?.some(
            (t) => t.id === request.variant,
          ),
      )
    ) {
      throw new Error("Неизвестный вариант макета");
    }
    const source = sources.find(({ descriptor }) =>
      Object.keys(descriptor.states).some(
        (key) => descriptor.group + "/" + key === request.id,
      ),
    );
    return {
      ...entry.summary,
      viewports,
      ...entry.detail(),
      ...source?.paths,
    };
  }
  const query = request.query.trim().toLowerCase();
  const words = query.split(/[\s/_-]+/u).filter(Boolean);
  const matches = entries.filter(
    ({ summary, terms }) =>
      (!request.kind || summary.kind === request.kind) &&
      (!request.status || summary.statuses?.includes(request.status)) &&
      words.every((word) => terms.includes(word)),
  );
  const exact = (entry: RecordEntry) =>
    Number(
      [entry.summary.id, entry.summary.title].some(
        (text) => text.toLowerCase() === query,
      ),
    );
  matches.sort((a, b) => exact(b) - exact(a));
  return {
    matches: matches.slice(0, request.limit).map((record) => record.summary),
    total: matches.length,
  };
}

// Дескриптор и его TS-импорты читаются в свежем контексте даже при долгой сессии MCP.
if (parentPort) {
  const { root, base, request, publishedOnly, a11yErrors } = workerData as {
    root: string;
    base?: string;
    request: Lookup;
    publishedOnly: boolean;
    a11yErrors?: string[];
  };
  parentPort.postMessage(
    lookup(root, base, request, publishedOnly, a11yErrors),
  );
}
