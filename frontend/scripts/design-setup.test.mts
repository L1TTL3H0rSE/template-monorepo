import assert from "node:assert/strict";
import { once } from "node:events";
import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test } from "node:test";
import { parseEnv } from "node:util";

import { setup, updateEnv } from "../packages/design-catalog/src/cli/setup.mts";

const key = "NUXT_PUBLIC_OPENDESIGN_PROJECT_URL";
const url = "http://127.0.0.1:17573/projects/new";

test("сохраняет CRLF, комментарии и значения соседних переменных", () => {
  const initial = [
    "# Настройки",
    'DESCRIPTION="multiline',
    `${key}=inside-description`,
    'value"',
    `export ${key} = "http://localhost:7456/projects/old" # editor`,
    "API_PROVIDER=mock",
    "",
  ].join("\r\n");
  const updated = updateEnv(initial, url);
  assert.equal(
    updated,
    initial.replace('"http://localhost:7456/projects/old"', url),
  );
  assert.equal(parseEnv(updated)[key], url);
  assert.equal(updateEnv(updated, url), updated);
});

test("добавляет настройку в пустой файл и сохраняет строку без перевода строки", () => {
  assert.equal(updateEnv("", url), `${key}=${url}\n`);
  assert.equal(
    updateEnv("API_PROVIDER=mock", url),
    `API_PROVIDER=mock\n${key}=${url}\n`,
  );
});

test("регистрирует папку и систему один раз, затем обновляет токены", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "design-setup-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const frontend = join(root, "frontend");
  await mkdir(frontend, { recursive: true });
  await writeFile(
    join(frontend, "design.config.json"),
    JSON.stringify({
      project: "opendesign",
      env: "applications/web/.env",
      catalog: "unused.ts",
    }),
  );
  const folder = join(frontend, "opendesign");
  const source = join(folder, "design-system");
  const build = join(folder, "opendesign-build");
  const web = join(frontend, "applications", "web");
  const env = join(web, ".env");
  const tokens = join(source, "tokens.css");
  await Promise.all(
    [source, build, web].map((path) => mkdir(path, { recursive: true })),
  );
  await Promise.all([
    writeFile(join(build, "frame.html"), ""),
    writeFile(join(source, "DESIGN.md"), "# Starter"),
    writeFile(join(source, "components.html"), "<button>OK</button>"),
    writeFile(join(source, "samples.js"), "document.body.dataset.ready = '1';"),
    writeFile(join(source, "catalog.json"), '{"components": []}'),
    writeFile(
      join(source, "manifest.json"),
      JSON.stringify({ name: "Starter", category: "Product UI" }),
    ),
    writeFile(tokens, ":root { --color: red; }"),
    writeFile(env, "NUXT_PUBLIC_API_PROVIDER=mock\n"),
  ]);

  const project = {
    id: "test-project",
    metadata: { baseDir: "" },
    designSystemId: "",
  };
  const system = { id: "", path: "", status: "" };
  const mutations: string[] = [];
  const server = createServer(async (request, response) => {
    function send(data: unknown, status = 200) {
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(JSON.stringify(data));
    }
    const route = new URL(request.url ?? "/", "http://127.0.0.1");
    try {
      if (request.method === "GET") {
        if (route.pathname === "/api/projects") {
          return send({ projects: project.metadata.baseDir ? [project] : [] });
        }
        const systemRoute = `/api/design-systems/${encodeURIComponent(system.id)}`;
        if (system.id && route.pathname === systemRoute) {
          return send({ designSystem: system, id: system.id });
        }
        if (system.id && route.pathname === `${systemRoute}/file`) {
          return send({
            file: {
              content: await readFile(
                join(system.path, route.searchParams.get("path") ?? ""),
                "utf8",
              ),
            },
          });
        }
        return send({}, 404);
      }

      mutations.push(`${request.method} ${route.pathname}`);
      let body = "";
      for await (const chunk of request.setEncoding("utf8")) {
        body += chunk;
      }
      const data = JSON.parse(body);
      if (route.pathname === "/api/import/folder") {
        project.metadata.baseDir = data.baseDir;
        return send({ project });
      }
      if (route.pathname === "/api/design-systems/install") {
        assert.equal(data.source, "local");
        system.path = data.path;
        system.id = `user:${basename(system.path)}`;
        const metadata = JSON.parse(
          await readFile(join(system.path, "metadata.json"), "utf8"),
        );
        assert.equal(metadata.title, "Starter");
        assert.equal(metadata.artifactMode, "agent-managed");
        system.status = metadata.status;
        return send({ designSystem: system });
      }
      assert.equal(route.pathname, `/api/projects/${project.id}`);
      assert.equal(data.designSystemId, system.id);
      project.designSystemId = data.designSystemId;
      return send({ project });
    } catch (error) {
      send({ error: String(error) }, 500);
    }
  }).listen(0, "127.0.0.1");
  context.after(() => {
    server.close();
    server.closeAllConnections();
  });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const origin = `http://127.0.0.1:${address.port}`;
  const expected = {
    editor: `${origin}/projects/${project.id}`,
    catalog: `${origin}/api/projects/${project.id}/raw/index.html`,
  };

  assert.deepEqual(await setup(frontend, origin), expected);
  assert.equal(project.metadata.baseDir, realpathSync.native(folder));
  assert.equal(
    await readFile(env, "utf8"),
    `NUXT_PUBLIC_API_PROVIDER=mock\n${key}=${expected.editor}\n`,
  );
  assert.deepEqual(
    JSON.parse(await readFile(join(system.path, "catalog.json"), "utf8")),
    { components: [] },
  );
  assert.equal(
    await readFile(join(system.path, "tokens.css"), "utf8"),
    ":root { --color: red; }",
  );
  assert.equal(
    await readFile(join(system.path, "samples.js"), "utf8"),
    "document.body.dataset.ready = '1';",
  );
  await writeFile(tokens, ":root { --color: blue; }");
  assert.deepEqual(await setup(frontend, undefined), expected);
  assert.equal(
    await readFile(join(system.path, "tokens.css"), "utf8"),
    ":root { --color: blue; }",
  );
  assert.deepEqual(mutations, [
    "POST /api/import/folder",
    "POST /api/design-systems/install",
    `PATCH /api/projects/${project.id}`,
  ]);
});
