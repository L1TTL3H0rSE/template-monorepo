import { execFile } from "node:child_process";
import { existsSync, globSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseEnv, promisify } from "node:util";

import { compileString } from "sass-embedded";
import { loadEnv, normalizePath, type UserConfig } from "vite";

import { devDiscovery } from "./dev-discovery.mts";
import { frameFiles } from "./discover.mts";
import { catalogData } from "./model.ts";
import { designProject, type loadCatalog } from "./project-catalog.mts";
import { renderPage } from "./shell.mts";
import { catalogVite } from "./vite.mts";

const execute = promisify(execFile);
const projectModule = "virtual:design-project";
const metadataModule = "virtual:design-metadata";
const moduleIds = new Set([projectModule, metadataModule]);

const quotedPath = (file: string) => JSON.stringify(normalizePath(file));
const here = (file: string) => quotedPath(resolve(import.meta.dirname, file));

export function projectVite(frontendRoot: string, appId?: string): UserConfig {
  const selected = designProject(frontendRoot, appId);
  const { project, root, components, directory, source, config, roots } =
    selected;
  const app = resolve(directory, "app");
  const screens = resolve(directory, "screens");
  const manifest = resolve(project, "publish.json");
  const scss = resolve(source, "assets/scss");
  const common = selected.id === "components";

  function frameImports() {
    const descriptors: string[] = [];
    const examples: string[] = [];
    const loaders: string[] = [];
    const imports: string[] = [];
    for (const root of roots) {
      const files = frameFiles(root);
      for (const file of files.descriptors) {
        const binding = "descriptor" + imports.length;
        const path = resolve(root, file);
        const renderer = path.replace(/\.frames\.ts$/u, ".frame.vue");
        imports.push(`import ${binding} from ${quotedPath(path)};`);
        descriptors.push(`${quotedPath(path)}: ${binding}`);
        loaders.push(
          `${quotedPath(renderer)}: () => import(${quotedPath(renderer)}).then(x => x.default)`,
        );
      }
      for (const file of files.examples) {
        const binding = "example" + imports.length;
        const path = resolve(root, file);
        imports.push(`import ${binding} from ${quotedPath(path + "?raw")};`);
        examples.push(`${quotedPath(path)}: ${binding}`);
      }
    }
    return { imports, descriptors, examples, loaders };
  }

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
    discoveryRoots: [...roots, ...(common ? [] : [app, screens])],
    prepare: {
      inputs: [
        resolve(source, "components"),
        resolve(source, "assets"),
        resolve(components, "scripts"),
        resolve(components, "design"),
        resolve(components, "tsconfig.json"),
        resolve(root, "opendesign/design-system/frames"),
        resolve(root, "opendesign/design-system/links.html"),
        resolve(root, "opendesign/design-system/DESIGN.md"),
        resolve(root, "opendesign/design-system/manifest.json"),
      ],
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
          {
            find: /^@starter\/components$/u,
            replacement: resolve(source, "index.ts"),
          },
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
          resolveId(id) {
            if (moduleIds.has(id)) {
              return "\0" + id;
            }
          },
          load(id) {
            if (!moduleIds.has(id.slice(1))) {
              return;
            }
            const { imports, descriptors, examples, loaders } = frameImports();
            if (id === "\0" + metadataModule) {
              const settings = common
                ? `const config = ${JSON.stringify(config)};`
                : `import config from ${quotedPath(selected.configFile)};`;
              return [
                ...imports,
                settings,
                `import publication from ${quotedPath(manifest)};`,
                `import { assembleCatalog, frameGroupsWithExamples, withPublication } from ${here("model.ts")};`,
                `import { projectSections } from ${here("sections.ts")};`,
                `const groups = frameGroupsWithExamples({${descriptors}}, {${examples}});`,
                `export const catalog = withPublication(assembleCatalog(groups, projectSections(config)), publication);`,
                `export const title = config.title;`,
              ].join("\n");
            }
            const shell = config.shell
              ? `export { default as shell } from ${quotedPath(resolve(directory, config.shell.component))};`
              : "export const shell = null;";
            const primitives = previewImports(
              "[A-Z]*.vue",
              resolve(source, "components"),
              "components/",
            );
            const previews = [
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
              ...imports.filter((statement) => !statement.includes("?raw")),
              `import ${quotedPath(resolve(scss, "global.scss"))};`,
              `import { componentsPlugin } from ${quotedPath(resolve(source, "index.ts"))};`,
              `import { createRegistry } from ${here("registry.ts")};`,
              `import FrameLink from ${here("FrameLink.vue")};`,
              `export const registry = createRegistry({${descriptors}}, {${loaders}});`,
              `export const primitives = {${primitives}};`,
              `export const previewComponents = {${previews}};`,
              shell,
              "export function install(app) { app.use(componentsPlugin, { linkComponent: FrameLink }); }",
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
          source: catalogData(catalog, publication, true),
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
      for (const item of catalog.sections.flatMap((section) => section.items)) {
        if (!item.activeRoute) {
          continue;
        }
        for (const file of [
          ...Object.values(item.legacyArtifacts ?? {}),
          ...Object.values(item.artifacts ?? {}),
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
