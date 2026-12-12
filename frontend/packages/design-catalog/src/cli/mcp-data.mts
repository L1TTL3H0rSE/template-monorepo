import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { parentPort, workerData } from "node:worker_threads";

import { parse, serialize, type DefaultTreeAdapterTypes } from "parse5";

import { changedFrames } from "./impact.mts";
import { designContext, type ContextRequest } from "./mcp-context.mts";
import { htmlPreview } from "./mcp-privacy.mts";
import { publishedCatalog } from "./mcp-publication.mts";
import { readReview } from "./read-review.mts";
import { usageIndex, frameSources } from "./used-by.mts";
import { appIds } from "./workspace.mts";
import { coverage } from "../catalog/coverage.ts";
import { reviewResults } from "../catalog/reviewResults.ts";
import {
  catalogStates,
  stableStateId,
  type CatalogState,
} from "../catalog/states.ts";
import { frameId } from "../model.ts";
import type { ComponentContract } from "../playground.ts";
import { selectProfile } from "../profiles.ts";
import { loadCatalog, projectView } from "../project-catalog.mts";
import { sourceFile } from "../resources.mts";
import { workspaceProvenance } from "../snapshot.mts";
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
  | ContextRequest
  | { changed: string[]; allApps: boolean; report?: string }
  | {
      id: string;
      usages?: boolean;
      allApps?: boolean;
      device?: string;
      profile?: string;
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
  stableId?: string;
  kind: Kind;
  title: string;
  url?: string;
  statuses?: Status[];
};
type RecordEntry = { summary: Entry; terms: string; detail: () => object };

async function artifactSample(
  read: (path: string) => string | Promise<string>,
  state: CatalogState,
  file = state.artifact,
) {
  if (!file) {
    return {};
  }
  const scenario = state.item.scenarioIds?.[state.values.join("/")];
  const source = await read(file);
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
    ...htmlPreview(html),
  };
}

function localCatalog(root: string) {
  const app = loadCatalog(root);
  const project = realpathSync(app.project);
  const common = realpathSync(join(root, "opendesign"));
  const localContracts = join(root, ".cache/design-system.catalog.json");
  return {
    catalog: projectView(app),
    system: readFileSync(
      existsSync(localContracts)
        ? localContracts
        : join(common, "design-system/catalog.json"),
      "utf8",
    ),
    read(file: string) {
      const owner = file.startsWith("design-system/") ? common : project;
      return readFileSync(sourceFile(owner, file), "utf8");
    },
    local: { project, publication: app.publication, id: app.id },
    scenarioIds: undefined,
    provenance: { mode: "workspace", ...workspaceProvenance(root, app.id) },
  };
}

async function lookup(
  root: string,
  base: string | undefined,
  request: Lookup,
  source:
    | ReturnType<typeof localCatalog>
    | Awaited<ReturnType<typeof publishedCatalog>>,
  a11yErrors: string[] = [],
) {
  const { catalog, local, read, scenarioIds } = source;
  const system: DesignSystem = JSON.parse(source.system);
  const { viewports } = catalog;
  const profile = selectProfile(
    viewports,
    "id" in request ? request.profile : undefined,
  );
  const device =
    "id" in request ? (request.device ?? profile?.device) : undefined;
  if (device && !resolveSize(viewports, device)) {
    throw new Error("Неизвестный размер: " + device);
  }
  const states = catalogStates(catalog.sections);
  const sources = local ? frameSources(root, local.id) : [];
  const availableFrames = new Set(
    sources.flatMap(({ descriptor, stateRenderers }) =>
      Object.keys(stateRenderers).map((id) => descriptor.group + "/" + id),
    ),
  );
  const entries: RecordEntry[] = [];
  function stateCoverage(state: CatalogState) {
    const row = coverage(state);
    if (scenarioIds) {
      row.scenarios = scenarioIds[row.id] ?? [];
    }
    return row;
  }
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
    if (profile) {
      hash.set("profile", profile.id);
    }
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
    if (!local) {
      if (request.report || request.changed.length || request.allApps) {
        throw new Error(
          "Анализ файлов и локальных отчётов доступен только в рабочем проекте.",
        );
      }
      return {
        results: states.map((state) => {
          const row = stateCoverage(state);
          return {
            id: row.id,
            app: catalog.app,
            title: state.context + " · " + state.title,
            coverage: row,
            url: urlFor(row.id, !!state.artifact),
          };
        }),
      };
    }
    const selected = local.id;
    const site = join(root, "dist/design", selected);
    const reviews = request.report
      ? reviewResults(
          readReview(root, selected, request.report),
          selected,
          JSON.parse(readFileSync(sourceFile(site, "revisions.json"), "utf8"))
            .latest,
        )
      : undefined;
    const ids = request.allApps ? appIds(root) : [selected];
    return {
      results: ids.flatMap((app) => {
        const entries =
          app === selected
            ? states.filter((state) => !state.item.id.startsWith("draft/"))
            : catalogStates(
                projectView(loadCatalog(root, app)).sections,
              ).filter((state) => !state.item.id.startsWith("draft/"));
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
      const draft = item.id.startsWith("draft/");
      const title = state.values.length
        ? item.title + " · " + state.title
        : item.title;
      add(
        {
          id: state.file,
          stableId: stableStateId(state),
          kind: "prototype",
          title,
          url:
            draft && base
              ? new URL(
                  "__design__/" +
                    state.file.split("/").map(encodeURIComponent).join("/"),
                  base,
                ).href
              : urlFor(state.file),
          statuses: draft ? ["draft", "without-vue"] : ["without-vue"],
        },
        [item.id, item.description, section.title].join(" "),
        async () => ({
          description: item.description,
          coverage: stateCoverage(state),
          ...(await artifactSample(read, state, state.file)),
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
        local &&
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
        async () => ({
          description: item.description,
          contract,
          states: groupStates.map((s) => ({
            id: frameId(s.file),
            title: s.title,
          })),
          ...(await artifactSample(read, state)),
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
      async () => ({
        group: item.group,
        coverage: stateCoverage(state),
        figma: item.figma?.[state.values.join("/")],
        scenarios: scenarioIds
          ? scenarioIds[id]?.map((scenario) => ({ id: scenario }))
          : item.scenarios?.[state.values.join("/")],
        component: item.primitive,
        vueExample: item.vueExamples?.[state.values.join("/")],
        ...(await artifactSample(
          read,
          state,
          "id" in request && request.variant && request.id === id
            ? state.item.artifactTargets?.[state.values.join("/")]?.find(
                (t) => t.id === request.variant,
              )?.entry
            : state.artifact,
        )),
      }),
    );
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

  if ("goal" in request) {
    return designContext(
      request,
      entries.map(({ summary }) => summary),
      states,
      system.components,
    );
  }
  if ("id" in request) {
    const entry = entries.find(
      (record) =>
        record.summary.id === request.id ||
        record.summary.stableId === request.id,
    );
    if (!entry) {
      throw new Error("Запись каталога не найдена: " + request.id);
    }
    if (entry.summary.kind === "component") {
      if (!local) {
        if (request.usages) {
          throw new Error(
            "Поиск импортов Vue доступен только в рабочем проекте.",
          );
        }
        return { ...entry.summary, viewports, ...(await entry.detail()) };
      }
      const owner = states.find((state) => state.item.group === request.id)!;
      const used_by = usageIndex(
        root,
        owner.item,
        states,
        request.allApps && owner.item.primitive ? undefined : local.id,
      );
      return request.usages
        ? { ...entry.summary, used_by }
        : { ...entry.summary, viewports, ...(await entry.detail()), used_by };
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
    const frameSource = sources.find(({ descriptor }) =>
      Object.keys(descriptor.states).some(
        (key) => descriptor.group + "/" + key === request.id,
      ),
    );
    return {
      ...entry.summary,
      viewports,
      profile,
      ...(await entry.detail()),
      ...frameSource?.paths,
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
  const { root, base, app, request, revision, a11yErrors } = workerData as {
    root: string;
    app: string;
    base?: string;
    request: Lookup;
    revision?: string;
    a11yErrors?: string[];
  };
  const source =
    base && revision
      ? await publishedCatalog(base, revision, app)
      : localCatalog(root);
  const data = await lookup(root, base, request, source, a11yErrors);
  parentPort.postMessage({ ...data, provenance: source.provenance });
}
