import { readFileSync } from "node:fs";
import { posix, resolve } from "node:path";

import { registeredRoutes, type FrameGroup } from "./model.ts";
import type { Navigation } from "./navigation.ts";

export function renderPage(
  project: string,
  file: string,
  preview: string,
  activeRoute: string,
  descriptors: FrameGroup[],
  navigation: Navigation,
) {
  const dir = posix.dirname(file);
  const target = (path: string) => posix.relative(dir, path);
  const routes = registeredRoutes(descriptors);
  const escape = (text: string) =>
    text
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  function link(route: string, label: string, className: string) {
    const destination = routes.get(route);
    label = escape(label);
    if (!destination) {
      return `<a class="${className}" role="link" aria-disabled="true">${label} (сценарий недоступен)</a>`;
    }
    const search = new URLSearchParams({
      frame: destination.frame,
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
        ${link(navigation.brand.to, navigation.brand.label, "layout__brand")}
        <nav class="layout__nav">
          ${navigation.links.map(({ to, label }) => link(to, label, "layout__link")).join("\n          ")}
        </nav>
      </div>
    </header>
    <main class="layout__main container">
      <div data-artifact-body>${inner}</div>
    </main>
    <footer class="layout__footer">
      <div class="container">
        <small>${escape(navigation.footer)}</small>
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
