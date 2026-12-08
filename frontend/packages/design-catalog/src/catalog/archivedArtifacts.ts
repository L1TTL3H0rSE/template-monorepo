import {
  matchesArtifactFixture,
  artifactPreviewHref,
  frameId,
  type CatalogItem,
} from "../model.ts";
import { isArtifactHtmlPath } from "../urls.ts";

type Artifact = Pick<
  CatalogItem,
  "artifactFixture" | "artifactFixtures" | "artifactFixturePrefix"
> & {
  version?: string;
  href: (fixture?: string, variant?: string) => string | undefined;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isOptionalString(value: unknown) {
  return value == null || typeof value === "string";
}

function isStringRecord(value: unknown) {
  return (
    isRecord(value) &&
    Object.values(value).every((entry) => typeof entry === "string")
  );
}

export function archivedArtifacts(source: string, root: URL) {
  const assignment = /^window\.openDesignCatalog = (\{[\s\S]*\});\s*$/u.exec(
    source,
  );
  if (!assignment) {
    throw new Error("У ревизии нет читаемого каталога HTML.");
  }
  const catalog: unknown = JSON.parse(assignment[1]!);
  if (!isRecord(catalog) || !Array.isArray(catalog.sections)) {
    throw new Error("У ревизии нет читаемого каталога HTML.");
  }
  const result = new Map<string, Artifact>();
  for (const section of catalog.sections) {
    if (!isRecord(section) || !Array.isArray(section.items)) {
      continue;
    }
    for (const entry of section.items) {
      if (
        !isRecord(entry) ||
        !isStringRecord(entry.frames) ||
        !isStringRecord(entry.artifacts) ||
        !isOptionalString(entry.activeRoute) ||
        !isOptionalString(entry.artifactFixture) ||
        !isOptionalString(entry.artifactFixturePrefix) ||
        (entry.artifactFixtures != null &&
          (!Array.isArray(entry.artifactFixtures) ||
            !entry.artifactFixtures.every(
              (fixture) => typeof fixture === "string",
            ))) ||
        (entry.scenarioIds != null && !isStringRecord(entry.scenarioIds)) ||
        (entry.referenceVersions != null &&
          !isStringRecord(entry.referenceVersions))
      ) {
        continue;
      }
      const item = entry as unknown as CatalogItem;
      for (const [key, file] of Object.entries(item.frames)) {
        const html = item.artifacts?.[key];
        if (!html || !isArtifactHtmlPath(html)) {
          continue;
        }
        result.set(frameId(file) ?? file, {
          version: item.referenceVersions?.[html],
          artifactFixture: item.artifactFixture ?? undefined,
          artifactFixtures: item.artifactFixtures ?? undefined,
          artifactFixturePrefix: item.artifactFixturePrefix ?? undefined,
          href(fixture, variant) {
            if (!matchesArtifactFixture(item, fixture, key, variant)) {
              return;
            }
            const href = artifactPreviewHref(item, key, fixture, variant);
            return href && new URL(href, root).href;
          },
        });
      }
    }
  }
  return result;
}
