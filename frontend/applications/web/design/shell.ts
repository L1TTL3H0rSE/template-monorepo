import { readFileSync } from "node:fs";
import { posix, resolve } from "node:path";

import type { FrameGroup } from "@starter/design-catalog/model";
import type { ViteDevServer } from "vite";
import { createSSRApp, defineComponent, h } from "vue";
import { renderToString } from "vue/server-renderer";
export async function renderPage(
  server: ViteDevServer,
  project: string,
  file: string,
  preview: string,
  activeRoute: string,
  descriptors: FrameGroup[],
) {
  const root = import.meta.dirname;
  const { default: AppShell } = await server.ssrLoadModule(
    "/@fs/" +
      resolve(root, "../app/components/AppShell.vue").replaceAll("\\", "/"),
  );
  const { componentsPlugin } = await server.ssrLoadModule(
    "@starter/components",
  );
  const dir = posix.dirname(file);
  const target = (path: string) => posix.relative(dir, path);
  const link = defineComponent({
    props: { to: { type: String, required: true } },
    setup(props, { slots }) {
      return () => {
        const group = descriptors.find((d) => d.routes?.[props.to]);
        const state = group?.routes?.[props.to]?.state;
        const active = props.to === activeRoute;
        return group && state
          ? h(
              "a",
              {
                href:
                  target("opendesign-build/frame.html") +
                  "?" +
                  new URLSearchParams({ frame: group.group + "/" + state }),
                class: active ? "router-link-active" : undefined,
                "aria-current": active ? "page" : undefined,
              },
              slots.default?.(),
            )
          : h("span", slots.default?.());
      };
    },
  });
  const marker = "<!-- page-content -->";
  const source = readFileSync(resolve(project, file), "utf8");
  const match = /<body\b[^>]*>([\s\S]*?)<\/body>/iu.exec(source);
  if (!match?.[1]?.includes(marker)) {
    throw new Error("Укажите " + marker + " в " + file);
  }
  const inner = match[1]
    .slice(match[1].indexOf(marker) + marker.length)
    .replace(/<(\/?)(?:main)(?=[\s>])/giu, "<$1section");
  const app = createSSRApp({
    render: () =>
      h(AppShell, null, {
        default: () => h("div", { "data-artifact-body": "", innerHTML: inner }),
      }),
  });
  app.use(componentsPlugin, { linkComponent: link });
  const shell = await renderToString(app);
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
