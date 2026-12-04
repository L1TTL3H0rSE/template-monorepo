export function catalogFrameHash(file: string): string {
  return "#" + new URLSearchParams({ frame: file }).toString();
}

export function designFrameFile(frame: string): string {
  return `opendesign-build/v1/${frame}.html`;
}

export function isArtifactHtmlPath(file: string) {
  return (
    file.endsWith(".html") &&
    !/[:\\%?#\p{Cc}]/u.test(file) &&
    file
      .split("/")
      .every((part) => part && !part.startsWith(".") && part === part.trim())
  );
}

function designProject(project: string | undefined) {
  if (!project || !URL.canParse(project)) {
    return;
  }
  const url = new URL(project);
  const route = url.pathname.match(
    /^(.*?)\/(?:api\/)?projects\/([^/]+)(?:\/.*)?$/u,
  );
  if (
    !route ||
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password
  ) {
    return;
  }
  return { base: url.origin + route[1], id: route[2] };
}

export function designCatalogFileUrl(
  project: string | undefined,
  file: string,
): string | undefined {
  const target = designProject(project);
  return (
    target &&
    `${target.base}/api/projects/${target.id}/raw/index.html${catalogFrameHash(file)}`
  );
}

export function designCatalogUrl(
  project: string | undefined,
  frame: string,
): string | undefined {
  return designCatalogFileUrl(project, designFrameFile(frame));
}

export function designEditorFileUrl(
  project: string | undefined,
  file: string,
): string | undefined {
  const target = designProject(project);
  if (
    !target ||
    (!file.startsWith("prototypes/") && !file.startsWith("design-system/")) ||
    !isArtifactHtmlPath(file)
  ) {
    return;
  }
  return `${target.base}/projects/${target.id}/files/${file.split("/").map(encodeURIComponent).join("/")}`;
}
