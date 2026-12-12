import type { CatalogSection } from "./model.ts";

export function artifactResources(catalog: { sections: CatalogSection[] }) {
  const entries = new Map<string, Set<string>>();
  for (const section of catalog.sections) {
    for (const item of section.items) {
      for (const targets of Object.values(item.artifactTargets ?? {})) {
        for (const target of targets) {
          if (!target.resources?.length) {
            continue;
          }
          const files = entries.get(target.entry) ?? new Set([target.entry]);
          for (const resource of target.resources) {
            files.add(resource);
          }
          entries.set(target.entry, files);
        }
      }
    }
  }
  return entries;
}

export function isolatedArtifactHref(origin: string, previewFile: string) {
  const url = new URL("/_open", origin);
  url.searchParams.set("file", previewFile);
  return url.href;
}
