export const listStates = ["list", "empty", "loading", "error"] as const;
export const dialogStates = ["closed", "create", "invalid", "saving"] as const;

export function characterFrame(
  list: (typeof listStates)[number],
  dialog: (typeof dialogStates)[number],
): string {
  return `screens/characters/${dialog === "closed" ? list : `${list}-${dialog}`}`;
}

export function designFileUrl(
  project: string | undefined,
  file: string,
): string | undefined {
  if (!project || !URL.canParse(project)) {
    return;
  }
  const url = new URL(project);
  const route = url.pathname.match(/^(.*\/projects\/[^/]+)(?:\/.*)?$/u);
  if (
    !route ||
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password
  ) {
    return;
  }
  url.pathname = `${route[1]}/files/${file}`;
  url.search = "";
  url.hash = "";
  return url.href;
}
