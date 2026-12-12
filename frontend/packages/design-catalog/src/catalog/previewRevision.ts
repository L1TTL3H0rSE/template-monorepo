import { catalog } from "virtual:design-metadata";
import initial from "virtual:design-prototype-revisions";
import { shallowRef } from "vue";

import { artifactResources } from "../artifact-preview";

// Меняем ключ только у iframe. URL сравнения остаётся прежним вместе
// с привязанными к нему областью, прокруткой и заметками.
const versions = shallowRef(initial);
const resources = import.meta.hot && artifactResources(catalog);
if (import.meta.hot) {
  import.meta.hot.accept("virtual:design-prototype-revisions", (updated) => {
    if (updated) {
      versions.value = updated.default;
    }
  });
}

export function previewRevision(src: string) {
  if (!import.meta.hot) {
    return 0;
  }
  const base = new URL(
    import.meta.env.BASE_URL + "__design__/",
    document.baseURI,
  );
  const url = new URL(src, document.baseURI);
  let file: string;
  if (url.origin === base.origin && url.pathname.startsWith(base.pathname)) {
    file = url.pathname.slice(base.pathname.length);
  } else if (
    url.origin === __DESIGN_ARTIFACT_ORIGIN__ &&
    url.pathname === "/_open"
  ) {
    const target = new URL(url.searchParams.get("file") ?? "", url.origin);
    file = target.pathname.slice(1);
  } else {
    return 0;
  }
  const entry = decodeURIComponent(file).replace(
    /^opendesign-build\/pages\//u,
    "",
  );
  let version = 0;
  for (const path of resources?.get(entry) ?? [entry]) {
    version += versions.value[path] ?? 0;
  }
  return version;
}
