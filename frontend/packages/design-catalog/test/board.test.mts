import assert from "node:assert/strict";
import test from "node:test";

import {
  boardOptions,
  planBoardChange,
  type BoardItem,
} from "../src/catalog/board.ts";
import { catalogStates } from "../src/catalog/states.ts";
import {
  assembleCatalog,
  withPublication,
  type FrameGroup,
} from "../src/model.ts";
import { quickSizes } from "../src/viewports.ts";

const group: FrameGroup = {
  group: "screens/sample",
  title: "Пример",
  description: "",
  section: "screens",
  order: 0,
  states: { view: "Просмотр" },
  artifactScenarios: { file: "prototypes/sample/page.html", states: ["view"] },
  artifactFixtures: ["sample-1"],
  artifactFixtureLabels: { "sample-1": "Подпись локального набора" },
};
const id = "screens/sample/view";
const sections = [{ id: "screens", title: "Экраны", items: [] }];
const viewports = {
  options: quickSizes,
  compact: 700,
  profiles: [
    { id: "compact", label: "Плотный", device: "mobile", fixture: "sample-1" },
  ],
};

test("подписи разрешены только известным наборам и не попадают в публичный каталог", () => {
  const catalog = assembleCatalog([group], sections);
  const published = withPublication(
    catalog,
    {
      frames: [id],
      artifacts: {},
      catalog: [],
    },
    true,
  );
  assert.ok(published.sections[0]!.items.length);
  assert.doesNotMatch(
    JSON.stringify(published),
    /artifactFixtureLabels|Подпись локального набора/u,
  );
  assert.equal(
    catalog.sections[0]!.items[0]?.artifactFixtureLabels?.["sample-1"],
    "Подпись локального набора",
  );
  assert.throws(
    () =>
      assembleCatalog(
        [{ ...group, artifactFixtureLabels: { other: "Чужой набор" } }],
        sections,
      ),
    /название набора/u,
  );
});

test("профиль с данными применяется целиком только к совместимым карточкам", () => {
  const catalog = assembleCatalog(
    [
      group,
      {
        ...group,
        group: "screens/other",
        artifactFixtures: undefined,
        artifactFixtureLabels: undefined,
        artifactFixturePrefix: "sample-",
      },
    ],
    sections,
  );
  const states = catalogStates(catalog.sections);
  const card = { id, width: 1200, height: 900 };
  const cards: BoardItem[] = [
    { ...card, key: "first", side: "vue" },
    { ...card, key: "second", side: "html" },
    { ...card, key: "external", side: "html" },
    { ...card, key: "prefix", id: "screens/other/view", side: "vue" },
  ];
  const settings = boardOptions(cards, states, viewports).flatMap(
    (g) => g.options,
  );
  const profile = settings.find((option) => option.id === "profile:compact")!;
  const fixture = settings.find((option) => option.id === "fixture:sample-1")!;
  assert.equal(fixture.label, "Подпись локального набора");
  const plan = planBoardChange(
    cards,
    states,
    profile.change,
    ["/frame.html", "/page.html", "https://external.test/page.html", "/other"],
    "https://local.test",
  );
  assert.deepEqual(plan.apply, [0, 1]);
  assert.deepEqual(plan.change, {
    profile: "compact",
    width: 390,
    height: 844,
    fixture: "sample-1",
  });
  assert.equal(plan.reload, true);
  assert.ok(cards.every((entry) => entry.width === 1200));
});
