import assert from "node:assert/strict";
import { test } from "node:test";

import { archivedArtifacts } from "../src/catalog/archivedArtifacts.ts";

const root = new URL("https://design.example/team/design/rev/older/");
const frame = "screens/character-profile/edit";
const data = (item: Record<string, unknown>) =>
  "window.openDesignCatalog = " +
  JSON.stringify({
    sections: [
      {
        items: [
          {
            frames: { editing: `opendesign-build/v1/${frame}.html` },
            activeRoute: "/characters",
            artifactFixture: "a",
            ...item,
          },
        ],
      },
    ],
  }) +
  ";\n";

test("архив восстанавливает путь HTML и сценарий из данных своей ревизии", () => {
  const legacy = archivedArtifacts(
    data({
      artifacts: { editing: "prototypes/profile/v1/edit.html" },
    }),
    root,
  ).get(frame);
  assert.equal(
    legacy?.href("a"),
    root.href + "opendesign-build/pages/prototypes/profile/v1/edit.html",
  );
  const scenarios = archivedArtifacts(
    data({
      artifacts: { editing: "prototypes/profile/v2/index.html" },
      artifactFixtures: ["a", "b"],
      scenarioIds: { editing: "rename" },
      referenceVersions: { "prototypes/profile/v2/index.html": "v2" },
    }),
    root,
  ).get(frame);
  assert.equal(scenarios?.version, "v2");
  assert.equal(
    scenarios?.href("b"),
    root.href +
      "opendesign-build/pages/prototypes/profile/v2/index.html?state=rename&fixture=b",
  );
  const readablePath = archivedArtifacts(
    data({
      artifacts: { editing: "prototypes/profile/Форма входа.html" },
    }),
    root,
  ).get(frame);
  assert.equal(
    decodeURI(readablePath!.href("a")!),
    root.href + "opendesign-build/pages/prototypes/profile/Форма входа.html",
  );
  const nullable = archivedArtifacts(
    data({
      artifacts: { editing: "prototypes/profile/view.html" },
      activeRoute: null,
      artifactFixture: null,
      artifactFixtures: null,
      scenarioIds: null,
      referenceVersions: null,
    }),
    root,
  ).get(frame);
  assert.equal(nullable?.href(), root.href + "prototypes/profile/view.html");
});

test("архив читает только данные и не выходит за пределы ревизии", () => {
  const legitimate = data({ artifacts: { editing: "current.html" } });
  assert.throws(() => archivedArtifacts(legitimate + "alert(1);", root));
  assert.throws(() =>
    archivedArtifacts("window.openDesignCatalog = fetch('elsewhere');", root),
  );
  for (const file of [
    "../current.html",
    "https://example.test/other.html",
    "nested/%2Fcurrent.html",
  ]) {
    assert.equal(
      archivedArtifacts(data({ artifacts: { editing: file } }), root).size,
      0,
    );
  }
});
