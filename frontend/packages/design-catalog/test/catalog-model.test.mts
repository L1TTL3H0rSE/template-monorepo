import assert from "node:assert/strict";
import test from "node:test";

import { captureContextOptions } from "../src/capture.mts";
import { coverage } from "../src/catalog/coverage.ts";
import { catalogStates, stableStateId } from "../src/catalog/states.ts";
import { catalogView, resolveCatalog } from "../src/catalogModel.ts";
import type { DesignPublication, FrameGroup } from "../src/model.ts";
import { checkedProfiles, selectProfile } from "../src/profiles.ts";

const breakpoints = {
  tablet: { $value: { value: 768, unit: "px" } },
  tablet_large: { $value: { value: 1024, unit: "px" } },
};
const config = {
  id: "portal",
  title: "Заявки",
  viewports: {
    profiles: [{ id: "office", label: "Плотный", device: "desktop" }],
  },
};
const orders: FrameGroup = {
  group: "screens/orders",
  descriptorFile: "Orders.frames.ts",
  section: "screens",
  title: "Заявки",
  order: 0,
  description: "",
  states: { edit: "Редактирование", empty: "Нет заявок", pending: "В работе" },
  artifacts: { edit: "prototypes/edit/index.html" },
};
const publication: DesignPublication = {
  catalog: [],
  frames: ["screens/orders/empty"],
  artifacts: {
    edit: { entry: "index.html", files: [] },
    candidate: {
      title: "Поиск",
      entry: "form.html",
      files: ["full.html"],
      states: { search: "form.html", full: "full.html" },
    },
  },
};
const files = [
  "prototypes/private/one.html",
  "prototypes/edit/index.html",
  "prototypes/candidate/form.html",
];

test("локальная витрина и публикация читают один каталог. Частный черновик остаётся в проекте", () => {
  const base = resolveCatalog([orders], config, breakpoints);
  const dev = catalogView(base, publication, "workspace", files);
  const shipped = catalogView(base, publication, "published", files);
  const workspace = catalogStates(dev.sections);
  const published = catalogStates(shipped.sections);
  assert.deepEqual(
    workspace.filter((s) => s.item.id.startsWith("draft/")).map(stableStateId),
    [files[0]],
  );
  assert.equal(workspace.length, 6);
  assert.deepEqual(published.map(stableStateId).sort(), [
    "published/candidate/full",
    "published/candidate/search",
    "screens/orders/edit",
    "screens/orders/empty",
  ]);
  for (const entry of published) {
    const same = workspace.find(
      (state) => stableStateId(state) === stableStateId(entry),
    )!;
    assert.equal(same.file, entry.file);
    assert.deepEqual(coverage(entry), coverage(same));
  }
  assert.equal(shipped.app, config.id);
  assert.deepEqual(shipped.viewports.profiles, dev.viewports.profiles);
  assert.ok(!JSON.stringify(shipped).includes("private/one"));
  const rows = published.map(coverage);
  assert.ok(
    rows.some(
      (s) => s.purpose === "prototype" && s.referencePublished && !s.paired,
    ),
  );
  assert.ok(
    rows.some(
      (s) =>
        s.purpose === "implementation" &&
        s.published &&
        !s.referencePublished &&
        !s.paired,
    ),
  );
  assert.ok(
    rows.some(
      (s) =>
        s.purpose === "implementation" &&
        s.published &&
        s.referencePublished &&
        s.paired,
    ),
  );
  assert.throws(
    () =>
      catalogView({ ...base, schemaVersion: 2 as 1 }, publication, "published"),
    /формат/u,
  );
  assert.throws(
    () =>
      catalogView(
        base,
        { ...publication, frames: ["screens/orders/moved"] },
        "published",
      ),
    /screens\/orders\/moved/u,
  );
});

test("конфигурация профиля проверяется до запуска Chromium и не меняет стандартные размеры", () => {
  const [office] = checkedProfiles(config.viewports.profiles);
  assert.equal(selectProfile(config.viewports, office!.id)?.label, "Плотный");
  assert.equal(selectProfile(config.viewports, undefined), undefined);
  assert.throws(
    () => selectProfile(config.viewports, "missing"),
    /недоступен/u,
  );
  for (const patch of [
    { id: "x/.." },
    { density: "a b" },
    { url: "http://localhost" },
    { textScale: 4 },
    { timezoneId: "No/Place" },
    { locale: "??" },
    { direction: "up" },
    { deviceScaleFactor: 0 },
  ]) {
    assert.throws(() => checkedProfiles([{ ...office, ...patch }]));
  }
  assert.throws(() => checkedProfiles([office, office]));
  assert.throws(
    () =>
      captureContextOptions(
        { width: 1920, height: 1080 },
        { ...office!, deviceScaleFactor: 4 },
      ),
    /16 Мп/u,
  );
  const app = resolveCatalog([], config, breakpoints);
  assert.equal(
    app.viewports.options.filter((size) => size.id === "desktop").length,
    1,
  );
});
