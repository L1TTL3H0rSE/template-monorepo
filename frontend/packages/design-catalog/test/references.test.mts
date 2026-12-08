import assert from "node:assert/strict";
import { test } from "node:test";

import {
  assembleCatalog,
  artifactPreviewHref,
  withPublication,
  type FrameGroup,
} from "../src/model.ts";
import { checkTarget, targetFiles } from "../src/references.ts";
import { checkScenarios } from "../src/scenarios.ts";
const entry = "prototypes/flow/Main.dc.html";
const before = { entry, id: "before", label: "До", hash: "logout" };
const after = {
  entry,
  id: "after",
  label: "После",
  query: { scene: "42", mode: "after" },
  fixtures: { customer: "pilot" },
  resources: ["prototypes/flow/vendor.js"],
};
const group: FrameGroup = {
  group: "screens/demo",
  section: "screens",
  title: "Пример",
  description: "",
  order: 0,
  states: { initial: "Начало", done: "Готово" },
  activeRoute: "/demo",
  artifactTargets: { initial: [before, after], done: [after] },
};
function make(data = group) {
  return assembleCatalog(
    [data],
    [{ id: "screens", items: [], title: "Примеры" }],
  );
}
test("a standalone document bypasses the shell, variants share the same source", () => {
  const item = make().sections[0]!.items[0]!;
  assert.equal(artifactPreviewHref(item, "initial"), entry + "#logout");
  assert.equal(
    artifactPreviewHref(item, "initial", "customer", "after"),
    entry + "?scene=42&mode=after&fixture=pilot",
  );
  assert.equal(artifactPreviewHref(item, "done", "unknown"), undefined);
  assert.equal(
    artifactPreviewHref(item, "initial", undefined, "missing"),
    undefined,
  );
  assert.equal(
    artifactPreviewHref(item, "initial", "customer", "before"),
    undefined,
  );
  assert(
    targetFiles(item.artifactTargets).includes("prototypes/flow/vendor.js"),
  );
  assert.throws(() =>
    make({ ...group, artifactTargets: { done: [before, before] } }),
  );
});
test("reject non-local resources and malformed scenario actions", () => {
  for (const path of [
    "https://example.org/a.html",
    "../x.html",
    "prototypes/../x.html",
    "prototypes/a/index.html#secret",
    "prototypes/%2e%2e/x.html",
  ]) {
    assert.throws(() => checkTarget({ ...before, entry: path }));
  }
  assert.throws(() =>
    checkTarget({ ...after, resources: ["prototypes/../../secrets"] }),
  );
  assert.throws(() =>
    checkTarget({ ...after, query: { url: "javascript:evil()" } }),
  );
  assert.throws(() =>
    checkScenarios([
      {
        id: "bad",
        title: "Ошибка",
        steps: [{ action: "press", element: "form", value: "Control+R" }],
      },
    ]),
  );
});
test("development scenarios stay out of public catalog data", () => {
  const catalog = make({
    ...group,
    scenarios: {
      initial: [
        {
          id: "start",
          title: "Тест",
          steps: [{ action: "click", element: "start" }],
        },
      ],
    },
  });
  assert(catalog.sections[0]!.items[0]!.scenarios?.initial);
  const published = withPublication(
    catalog,
    { catalog: [entry], artifacts: {} },
    true,
  );
  assert.equal(published.sections[0]!.items[0]!.scenarios, undefined);
});
