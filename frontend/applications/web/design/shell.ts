import { readFileSync } from "node:fs";
import { posix, resolve } from "node:path";

import type { FrameGroup } from "@starter/design-catalog/model";

export function renderPage(
  project: string,
  file: string,
  preview: string,
  activeRoute: string,
  descriptors: FrameGroup[],
) {
  const dir = posix.dirname(file);
  const target = (path: string) => posix.relative(dir, path);
  function link(route: string, label: string, className: string) {
    const group = descriptors.find((descriptor) => descriptor.routes?.[route]);
    const destination = group?.routes?.[route];
    if (!group || !destination) {
      return `<a class="${className}" role="link" aria-disabled="true">${label} (сценарий недоступен)</a>`;
    }
    const search = new URLSearchParams({
      frame: group.group + "/" + destination.state,
    });
    if (destination.fixture) {
      search.set("fixture", destination.fixture);
    }
    const href =
      target("opendesign-build/frame.html") +
      "?" +
      search.toString().replaceAll("&", "&amp;");
    const active = route === activeRoute;
    return `<a href="${href}" class="${className}${active ? " router-link-active" : ""}"${active ? ' aria-current="page"' : ""}>${label}</a>`;
  }
  const marker = "<!-- page-content -->";
  const source = readFileSync(resolve(project, file), "utf8");
  const match = /<body\b[^>]*>([\s\S]*?)<\/body>/iu.exec(source);
  if (!match?.[1]?.includes(marker)) {
    throw new Error("Укажите " + marker + " в " + file);
  }
  const inner = match[1]
    .slice(match[1].indexOf(marker) + marker.length)
    .replace(/<(\/?)(?:main)(?=[\s>])/giu, "<$1section");
  const shell = `
  <div class="layout">
    <header class="layout__header">
      <div class="container layout__header-inner">
        ${link("/", "Starter", "layout__brand")}
        <nav class="layout__nav">
          ${link("/", "Главная", "layout__link")}
          ${link("/characters", "Персонажи", "layout__link")}
        </nav>
      </div>
    </header>
    <main class="layout__main container">
      <div data-artifact-body>${inner}</div>
    </main>
    <footer class="layout__footer">
      <div class="container">
        <small>Шаблон проекта. Замените содержимое на своё.</small>
      </div>
    </footer>
  </div>`;
  const base = posix.relative(posix.dirname(preview), dir) + "/";
  return source
    .replace(
      match[0],
      () => match[0].slice(0, match[0].indexOf(">") + 1) + shell + "</body>",
    )
    .replace(/<head\b[^>]*>/iu, (head) => head + '<base href="' + base + '">')
    .replace(
      /<\/head>/iu,
      () =>
        '<link rel="stylesheet" href="' +
        target("opendesign-build/shell.css") +
        '"></head>',
    );
}
