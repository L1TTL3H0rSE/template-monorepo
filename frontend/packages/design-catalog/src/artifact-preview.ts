export function isolatedArtifactHref(origin: string, previewFile: string) {
  const url = new URL("/_open", origin);
  url.searchParams.set("file", previewFile);
  return url.href;
}
