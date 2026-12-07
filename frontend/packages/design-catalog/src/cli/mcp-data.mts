import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { parentPort, workerData } from "node:worker_threads";

import { parse, serialize, type DefaultTreeAdapterTypes } from "parse5";

import { usageIndex, frameSources } from "./used-by.mts";
import { workspace } from "./workspace.mts";
import { catalogStates, type CatalogState } from "../catalog/states.ts";
import { frameId, withPublication, type DesignPublication } from "../model.ts";
import type { ComponentContract } from "../playground.ts";
import { projectCatalog } from "../project-catalog.mts";
import { sourceFile } from "../resources.mts";
import { isArtifactHtmlPath } from "../urls.ts";

export type Kind = "component" | "screen" | "state" | "token" | "prototype";
export type Lookup =
  | { id: string; usages?: boolean; allApps?: boolean }
  | { query: string; kind?: Kind; limit: number };
type Token = { name: string; value: string };
type DesignSystem = {
  components: ComponentContract[];
  tokens: Record<
    string,
    | Token[]
    | { label: string; colors: Token[] }[]
    | Record<string, Record<string, string>>
  >;
};
type Entry = { id: string; kind: Kind; title: string; url?: string };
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
        break;
      }
      if ("childNodes" in node) {
        nodes.push(...node.childNodes);
      }
    }
  }
  return {
    artifact: file,
    scenario,
    html: html.slice(0, 6000),
    truncated: html.length > 6000,
  };
}

function lookup(root: string, base: string | undefined, request: Lookup) {
  const project = realpathSync(workspace(root).project);
  const common = realpathSync(join(root, "opendesign"));
  const ownerOf = (file?: string) =>
    file?.startsWith("design-system/") ? common : project;
  const system: DesignSystem = JSON.parse(
    readFileSync(join(common, "design-system/catalog.json"), "utf8"),
  );
  const publication: DesignPublication = JSON.parse(
    readFileSync(join(project, "publish.json"), "utf8"),
  );
  const states = catalogStates(
    withPublication(projectCatalog(root), publication).sections,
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
    if (compare) {
      hash.set("compare", "1");
    }
    url.hash = hash.toString();
    return url.href;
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
        { id: state.file, kind: "prototype", title, url: urlFor(state.file) },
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
    const url = urlFor(id, !!state.artifact);
    const terms = [item.title, item.description, item.primitive ?? ""].join(
      " ",
    );
    if (!groups.has(item.group)) {
      groups.add(item.group);
      add(
        {
          id: item.group,
          kind: section.id === "components" ? "component" : "screen",
          title: item.title,
          url,
        },
        terms,
        () => ({
          description: item.description,
          contract,
          states: states
            .filter((s) => s.item === item)
            .map((s) => ({ id: frameId(s.file), title: s.title })),
          ...artifactSample(ownerOf(state.artifact), state),
        }),
      );
    }
    add({ id, kind: "state", title: state.title, url }, terms, () => ({
      group: item.group,
      component: item.primitive,
      vueExample: item.vueExamples?.[state.values.join("/")],
      ...artifactSample(ownerOf(state.artifact), state),
    }));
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
    const app = workspace(root);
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
        : { ...entry.summary, ...entry.detail(), used_by };
    }
    if (request.usages) {
      throw new Error(
        "Для used_by нужен ID группы компонентов из search_design.",
      );
    }
    const sources = frameSources(root, app.id).find(({ descriptor }) =>
      Object.keys(descriptor.states).some(
        (key) => descriptor.group + "/" + key === request.id,
      ),
    );
    return { ...entry.summary, ...entry.detail(), ...sources?.paths };
  }
  const query = request.query.trim().toLowerCase();
  const words = query.split(/[\s/_-]+/u).filter(Boolean);
  const matches = entries.filter(
    ({ summary, terms }) =>
      (!request.kind || summary.kind === request.kind) &&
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
  const { root, base, request } = workerData as {
    root: string;
    base?: string;
    request: Lookup;
  };
  parentPort.postMessage(lookup(root, base, request));
}
