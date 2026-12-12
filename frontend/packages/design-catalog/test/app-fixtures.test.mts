import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import type { Nuxt } from "nuxt/schema";

import { appFixtureUrls, readAppFixtures } from "../src/app-fixtures.mts";
import { fixtureMessage } from "../src/appFixtureProtocol.ts";
import openDesignModule from "../src/nuxt.mts";

const frame = "screens/characters/list";

test("Nuxt добавляет только явные dev-маршруты; архив хранит только ID", async (t) => {
  const workspace = mkdtempSync(join(tmpdir(), "opendesign workspace "));
  t.after(() => rmSync(workspace, { force: true, recursive: true }));
  const app = join(workspace, "applications", "storefront");
  const fixtures = join(app, "design", "fixtures");
  mkdirSync(fixtures, { recursive: true });
  writeFileSync(
    join(app, "design.config.ts"),
    'export default { id: "storefront" };',
  );
  writeFileSync(join(fixtures, "Demo.vue"), "<template><main /></template>");
  writeFileSync(
    join(fixtures, "nuxt.json"),
    JSON.stringify({ [frame]: "Demo.vue" }),
  );
  const routes: { path: string; meta: object }[] = [];
  const handlers: unknown[] = [];
  const nuxt = {
    options: {
      dev: false,
      rootDir: app,
      app: { baseURL: "/local/", buildAssetsDir: "/_nuxt/" },
      alias: {},
      runtimeConfig: { public: {} },
      devServerHandlers: handlers,
    },
    hook(name: string, callback: (routes: unknown[]) => void) {
      if (name === "pages:extend") {
        callback(routes);
      }
    },
  };
  await openDesignModule(undefined, nuxt as unknown as Nuxt);
  assert.equal(routes.length, 0);
  assert.equal(handlers.length, 0);
  nuxt.options.dev = true;
  await openDesignModule(undefined, nuxt as unknown as Nuxt);
  assert.equal(routes.length, 1);
  assert.equal(routes[0]?.path, "/__opendesign-fixtures/" + frame);
  assert.deepEqual(routes[0]?.meta, { layout: false });
  assert.equal(handlers.length, 1);
  assert.deepEqual(appFixtureUrls([frame], "/local/"), {
    [frame]: "/local/__opendesign-fixtures/" + frame,
  });
  assert.deepEqual(appFixtureUrls([frame]), { [frame]: null });

  writeFileSync(
    join(fixtures, "nuxt.json"),
    JSON.stringify({
      [frame]: { runtime: "route", page: "Demo.vue" },
    }),
  );
  routes.length = 0;
  await openDesignModule(undefined, nuxt as unknown as Nuxt);
  assert.deepEqual(routes[0]?.meta, { layout: false, designFixture: frame });
  assert.equal(readAppFixtures(app)[0]?.native, true);
});

test("список Nuxt-фикстур ограничен Vue-файлами приложения", (t) => {
  const root = mkdtempSync(join(tmpdir(), "opendesign-nuxt-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const fixtureDir = join(root, "design/fixtures");
  mkdirSync(fixtureDir, { recursive: true });
  const manifest = join(fixtureDir, "nuxt.json");
  writeFileSync(join(fixtureDir, "Demo.vue"), "<template><main /></template>");
  writeFileSync(manifest, JSON.stringify({ [frame]: "Demo.vue" }));
  assert.deepEqual(
    readAppFixtures(root).map(({ id }) => id),
    [frame],
  );
  writeFileSync(join(root, "Outside.vue"), "<template><main /></template>");
  writeFileSync(manifest, JSON.stringify({ [frame]: "../../Outside.vue" }));
  assert.throws(() => readAppFixtures(root), /внутри design\/fixtures/u);
  writeFileSync(
    manifest,
    JSON.stringify({
      [frame]: { runtime: "route", page: "../../Outside.vue" },
    }),
  );
  assert.throws(() => readAppFixtures(root), /внутри design\/fixtures/u);
  writeFileSync(
    manifest,
    JSON.stringify({
      [frame]: {
        runtime: "route",
        page: "Demo.vue",
        url: "https://example.test",
      },
    }),
  );
  assert.throws(() => readAppFixtures(root), /Недопустимый ID/u);
  writeFileSync(manifest, JSON.stringify({ "../showcase": "Demo.vue" }));
  assert.throws(() => readAppFixtures(root), /Недопустимый ID/u);
});

test("сообщение принимается только от окна, источника и сеанса открытого фрейма", () => {
  const origin = "http://localhost:3000";
  const source = {} as Window;
  const channel = "fixture-test";
  const data = {
    protocol: "opendesign-fixture",
    frame,
    channel,
    type: "apply",
    revision: 1,
    request: {
      width: 400,
      height: 600,
      selection: { date: "2026-12-08" },
      step: "create",
    },
  };
  const event = (change: Partial<MessageEvent>) =>
    ({ source, origin, data, ...change }) as MessageEvent;
  assert.deepEqual(fixtureMessage(event({}), source, origin, frame, channel), {
    type: "apply",
    revision: 1,
    request: data.request,
  });
  assert.equal(
    fixtureMessage(
      event({ source: {} as Window }),
      source,
      origin,
      frame,
      channel,
    ),
    undefined,
  );
  assert.equal(
    fixtureMessage(
      event({ origin: "https://example.test" }),
      source,
      origin,
      frame,
      channel,
    ),
    undefined,
  );
  assert.equal(
    fixtureMessage(event({}), source, origin, frame + "-other", channel),
    undefined,
  );
  assert.equal(
    fixtureMessage(event({}), source, origin, frame, channel + "-prior"),
    undefined,
  );
  assert.equal(
    fixtureMessage(
      event({ data: { ...data, request: { ...data.request, width: 0 } } }),
      source,
      origin,
      frame,
      channel,
    ),
    undefined,
  );
});
