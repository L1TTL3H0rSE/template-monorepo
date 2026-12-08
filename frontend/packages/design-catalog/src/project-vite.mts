import { execFile } from "node:child_process";
import { existsSync, globSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseEnv, promisify } from "node:util";

import { compileString } from "sass-embedded";
import { loadEnv, normalizePath, type UserConfig } from "vite";

import { appContracts } from "./app-contracts.mts";
import { appFixtureUrls, readAppFixtures } from "./app-fixtures.mts";
import { prepareInputs } from "./cli/prepare.mts";
import { devDiscovery } from "./dev-discovery.mts";
import { discoverFrameEntries } from "./discover.mts";
import {
  assembleCatalog,
  catalogData,
  frameId,
  withPublication,
  type DesignPublication,
} from "./model.ts";
import { designProject, type loadCatalog } from "./project-catalog.mts";
import { projectSections } from "./sections.ts";
import { renderPage } from "./shell.mts";
import { catalogVite } from "./vite.mts";

const execute = promisify(execFile);
const projectModule = "virtual:design-project";
const metadataModule = "virtual:design-metadata";
const moduleIds = new Set([projectModule, metadataModule]);

const quotedPath = (file: string) => JSON.stringify(normalizePath(file));
const here = (file: string) => quotedPath(resolve(import.meta.dirname, file));

export function projectVite(
  frontendRoot: string,
  appId?: string,
  appBase?: string,
): UserConfig {
  const selected = designProject(frontendRoot, appId);
  const {
    project,
    root,
    components,
    directory,
    source,
    config,
    roots,
    sources,
  } = selected;
  const app = resolve(directory, "app");
  const screens = resolve(directory, "screens");
  const manifest = resolve(project, "publish.json");
  const scss = resolve(source, "assets/scss");
  const common = selected.id === "components";
  const fixtureIds = common
    ? []
    : readAppFixtures(directory).map(({ id }) => id);
  const setup = resolve(directory, "design/setup.ts");
  const hasSetup = existsSync(setup);
  let publishedOnly = false;

  function previewImports(pattern: string, folder: string, prefix: string) {
    return globSync(pattern, { cwd: folder })
      .sort()
      .filter((file) => !/\.frame\.vue$|\.examples[\\/]/u.test(file))
      .map((file) => {
        const key = prefix + normalizePath(file);
        return `${JSON.stringify(key)}: () => import(${quotedPath(resolve(folder, file))}).then(x => x.default)`;
      });
  }

  const discovery = devDiscovery(selected);
  return catalogVite({
    workspace: root,
    project,
    metadata: metadataModule,
    projectId: selected.id,
    appContracts: common ? undefined : appContracts(selected),
    discoveryRoots: [
      ...sources.map(({ directory }) => directory),
      resolve(components, "design"),
      ...(common ? [] : [resolve(directory, "design")]),
      manifest,
    ],
    prepare: {
      inputs: prepareInputs(root),
      async run() {
        const { prepareDesign } = await import("./cli/prepare.mts");
        await prepareDesign(root, selected.id);
      },
    },
    editorProject(shared) {
      const key = "NUXT_PUBLIC_OPENDESIGN_PROJECT_URL";
      if (!shared || common) {
        return loadEnv("development", directory, key)[key];
      }
      // Nuxt уже поместил адрес редактора приложения в process.env.
      const file = resolve(components, ".env");
      return existsSync(file)
        ? parseEnv(readFileSync(file, "utf8"))[key]
        : undefined;
    },
    vite: {
      cacheDir: resolve(root, ".cache/vite-opendesign", selected.id),
      resolve: {
        alias: [
          { find: "~", replacement: app },
          { find: "#screens", replacement: screens },
        ],
      },
      define: {
        __COMPONENTS_BUILD_FINGERPRINT__: JSON.stringify("design-source"),
      },
      css: {
        preprocessorOptions: {
          scss: {
            loadPaths: [scss],
            additionalData: '@use "api" as *;\n',
          },
        },
      },
      plugins: [
        {
          name: "design-catalog-project",
          configResolved({ command }) {
            publishedOnly = command === "build";
          },
          resolveId(id) {
            if (moduleIds.has(id)) {
              return "\0" + id;
            }
          },
          async load(id) {
            if (!moduleIds.has(id.slice(1))) {
              return;
            }
            if (publishedOnly && id === "\0" + metadataModule) {
              return [
                "export const catalog = null;",
                `export const title = ${JSON.stringify(config.title)};`,
                `export const appFixtures = ${JSON.stringify(appFixtureUrls(fixtureIds))};`,
              ].join("\n");
            }
            let entries: ReturnType<typeof discoverFrameEntries>;
            if (publishedOnly) {
              entries = discoverFrameEntries(roots, [], false);
            } else {
              // Node сохраняет зависимости ESM в кеше до завершения процесса.
              const { stdout } = await execute(
                process.execPath,
                [
                  "--input-type=module",
                  "--eval",
                  "const { discoverFrameEntries } = await import(process.argv[1]); process.stdout.write(JSON.stringify(discoverFrameEntries(...JSON.parse(process.argv[2]))));",
                  pathToFileURL(resolve(import.meta.dirname, "discover.mts"))
                    .href,
                  JSON.stringify([roots, sources, false]),
                ],
                { maxBuffer: 8 * 1024 * 1024 },
              );
              entries = JSON.parse(stdout);
            }
            if (publishedOnly) {
              const publication: DesignPublication = JSON.parse(
                readFileSync(manifest, "utf8"),
              );
              const catalog = withPublication(
                assembleCatalog(
                  entries.map(({ descriptor }) => descriptor),
                  projectSections(config),
                ),
                publication,
                true,
              );
              const published = new Set(
                catalog.sections.flatMap(({ items }) =>
                  items.flatMap(({ frames }) =>
                    Object.values(frames).map(frameId),
                  ),
                ),
              );
              entries = entries.flatMap((entry) => {
                const { descriptor, stateRenderers } = entry;
                const visible = (state: string) =>
                  published.has(`${descriptor.group}/${state}`);
                const states = Object.fromEntries(
                  Object.entries(descriptor.states).filter(([state]) =>
                    visible(state),
                  ),
                );
                if (!Object.keys(states).length) {
                  return [];
                }
                for (const state of Object.keys(states)) {
                  if (!stateRenderers[state]) {
                    throw new Error(
                      `Не найден рендерер опубликованного состояния ${descriptor.group}/${state} в ${entry.path}`,
                    );
                  }
                }
                const routes = Object.fromEntries(
                  Object.entries(descriptor.routes ?? {}).filter(([, route]) =>
                    visible(route.state),
                  ),
                );
                return [
                  {
                    ...entry,
                    descriptor: { ...descriptor, states, routes },
                    stateRenderers: Object.fromEntries(
                      Object.entries(stateRenderers).filter(([state]) =>
                        visible(state),
                      ),
                    ),
                  },
                ];
              });
            }
            const key = (path: string) => normalizePath(relative(root, path));
            if (id === "\0" + metadataModule) {
              const settings = common
                ? `const config = ${JSON.stringify(config)};`
                : `import config from ${quotedPath(selected.configFile)};`;
              return [
                settings,
                `import publication from ${quotedPath(manifest)};`,
                `import tokens from ${quotedPath(resolve(source, "design-tokens.json"))};`,
                `import { projectViewports } from ${here("viewports.ts")};`,
                `import { assembleCatalog, withPublication } from ${here("model.ts")};`,
                `import { projectSections } from ${here("sections.ts")};`,
                `const groups = ${JSON.stringify(entries.map(({ path, descriptor }) => ({ ...descriptor, descriptorFile: key(path) })))};`,
                `export const catalog = withPublication({...assembleCatalog(groups, projectSections(config)),viewports: projectViewports(tokens.breakpoints, config.viewports, config.id)}, publication, false, ${JSON.stringify(
                  globSync("prototypes/**/*.html", { cwd: project })
                    .map((file) => normalizePath(file))
                    .sort(),
                )});`,
                `export const title = config.title;`,
                `export const appFixtures = ${JSON.stringify(appFixtureUrls(fixtureIds, appBase))};`,
              ].join("\n");
            }
            const shell = config.shell
              ? `export { default as shell } from ${quotedPath(resolve(directory, config.shell.component))};`
              : "export const shell = null;";
            const descriptors = Object.fromEntries(
              entries.map(({ path, descriptor }) => {
                const {
                  group,
                  section,
                  primitive,
                  extend,
                  defaults,
                  activeRoute,
                  routes,
                  states,
                } = descriptor;
                return [
                  key(path),
                  {
                    group,
                    section,
                    primitive,
                    extend,
                    defaults,
                    activeRoute,
                    routes,
                    states,
                  },
                ];
              }),
            );
            const assignments = Object.fromEntries(
              entries.map(({ path, stateRenderers }) => [
                key(path),
                Object.fromEntries(
                  Object.entries(stateRenderers).map(([state, path]) => [
                    state,
                    key(path),
                  ]),
                ),
              ]),
            );
            const renderers = new Set(
              entries.flatMap(({ stateRenderers }) =>
                Object.values(stateRenderers),
              ),
            );
            const loaders = [...renderers].map(
              (path) =>
                `${quotedPath(key(path))}: () => import(${quotedPath(path)}).then(x => x.default)`,
            );
            const publishedPrimitives = new Set(
              entries.flatMap(({ descriptor }) => descriptor.primitive ?? []),
            );
            const primitives = previewImports(
              "[A-Z]*.vue",
              resolve(source, "components"),
              "components/",
            ).filter(
              (statement) =>
                !publishedOnly ||
                [...publishedPrimitives].some((name) =>
                  statement.startsWith(`"components/${name}.vue"`),
                ),
            );
            const previews = publishedOnly
              ? []
              : [
                  ...previewImports(
                    "**/*.vue",
                    resolve(source, "components"),
                    "../../../packages/components/src/components/",
                  ),
                  ...(common
                    ? []
                    : [
                        ...previewImports(
                          "**/*.vue",
                          resolve(app, "components"),
                          "../app/components/",
                        ),
                        ...previewImports("**/*.vue", screens, "../screens/"),
                      ]),
                ];
            return [
              `import ${quotedPath(resolve(scss, "global.scss"))};`,
              `import { componentsPlugin } from ${quotedPath(resolve(source, "plugin.ts"))};`,
              `import { createRegistry } from ${here("registry.ts")};`,
              `import FrameLink from ${here("FrameLink.vue")};`,
              ...(hasSetup ? [`import setup from ${quotedPath(setup)};`] : []),
              `export const registry = createRegistry(${JSON.stringify(descriptors)}, {${loaders}}, ${JSON.stringify(assignments)});`,
              `export const primitives = {${primitives}};`,
              `export const previewComponents = {${previews}};`,
              shell,
              `export function install(app) { app.use(componentsPlugin, { linkComponent: FrameLink }); ${hasSetup ? "app.use(setup);" : ""} }`,
            ].join("\n");
          },
          configureServer(server) {
            const httpServer = server.httpServer;
            if (!httpServer) {
              return;
            }
            const log = (error: unknown) =>
              server.config.logger.error(String(error));
            httpServer.once("listening", () => {
              discovery
                .listen(
                  httpServer,
                  server.config.base,
                  Boolean(server.config.server.https),
                )
                ?.catch(log);
            });
            httpServer.once("close", () => discovery.close().catch(log));
          },
        },
      ],
    },
    async assets() {
      // Новый процесс перечитывает зависимости дескрипторов после изменений.
      const { stdout } = await execute(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          "const { loadCatalog } = await import(process.argv[1]); process.stdout.write(JSON.stringify(loadCatalog(process.argv[2], process.argv[3])));",
          pathToFileURL(resolve(import.meta.dirname, "project-catalog.mts"))
            .href,
          root,
          selected.id,
        ],
        { maxBuffer: 8 * 1024 * 1024 },
      );
      const { catalog, config, descriptors, publication } = JSON.parse(
        stdout,
      ) as ReturnType<typeof loadCatalog>;
      const files = [
        {
          fileName: "catalog-data.js",
          source: catalogData(
            catalog,
            publication,
            true,
            undefined,
            publishedOnly,
          ),
        },
      ];
      if (!config.shell) {
        return files;
      }
      const shellStyles = await readFile(
        resolve(directory, config.shell.styles),
        "utf8",
      );
      files.push({
        fileName: "shell.css",
        source: compileString('@use "api" as *;\n' + shellStyles, {
          loadPaths: [scss],
        }).css,
      });
      const previews = new Map<string, string>();
      for (const item of withPublication(
        catalog,
        publication,
        publishedOnly,
      ).sections.flatMap((section) => section.items)) {
        if (!item.activeRoute) {
          continue;
        }
        for (const file of [
          ...Object.values(item.legacyArtifacts ?? {}),
          ...Object.entries(item.artifacts ?? {})
            .filter(([key]) => !item.artifactTargets?.[key])
            .map(([, file]) => file),
        ]) {
          previews.set(file, item.activeRoute);
        }
      }
      for (const [file, route] of previews) {
        const fileName = "pages/" + file;
        files.push({
          fileName,
          source: renderPage(
            project,
            file,
            "opendesign-build/" + fileName,
            route,
            descriptors,
            config.shell.navigation,
          ),
        });
      }
      return files;
    },
  });
}
