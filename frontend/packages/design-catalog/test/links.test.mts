import assert from "node:assert/strict";
import test from "node:test";

import { assembleCatalog, type FrameGroup } from "../src/model.ts";
import {
  checkScenarios,
  scenarioCheckpoint,
  scenarioKind,
  type DesignScenario,
} from "../src/scenarios.ts";

const flow: DesignScenario = {
  id: "open",
  title: "Открыть форму",
  steps: [
    { action: "click", element: "open" },
    {
      action: "visible",
      element: "dialog",
      htmlFrame: "screens/form/edit",
      htmlVariant: "large",
      htmlFixture: "long",
    },
    { action: "focused", element: "field" },
    { action: "click", element: "close" },
  ],
};
const start: FrameGroup = {
  group: "screens/orders",
  descriptorFile: "Orders.frames.ts",
  section: "screens",
  title: "Заказы",
  order: 0,
  description: "",
  states: { list: "Список" },
  scenarios: { list: [flow] },
};
const target: FrameGroup = {
  ...start,
  group: "screens/form",
  descriptorFile: "Form.frames.ts",
  states: { edit: "Форма" },
  scenarios: {},
  artifactTargets: {
    edit: [
      {
        id: "large",
        label: "Широкая",
        entry: "prototypes/form/edit.html",
        fixtures: { long: "long-text" },
      },
    ],
  },
};

function assemble(end: FrameGroup) {
  return assembleCatalog(
    [start, end],
    [{ id: "screens", title: "Экраны", items: [] }],
  );
}
test("ссылки сценария разрешаются после сборки всех групп, включая варианты и данные", () => {
  assert.equal(assemble(target).sections[0]?.items.length, 2);
  for (const end of [
    { ...target, group: "screens/deleted" },
    { ...target, artifactTargets: {} },
    {
      ...target,
      artifactTargets: {
        edit: [{ ...target.artifactTargets!.edit![0]!, id: "compact" }],
      },
    },
    {
      ...target,
      artifactTargets: {
        edit: [
          {
            ...target.artifactTargets!.edit![0]!,
            fixtures: { small: "short" },
          },
        ],
      },
    },
  ]) {
    assert.throws(
      () => assemble(end),
      /Orders\.frames\.ts → screens\/orders\/list → open → шаг 2 → screens\/form\/edit → large → long/u,
    );
  }
  assert.throws(
    () =>
      assemble({
        ...target,
        routes: { "/form": { state: "edit", fixture: "missing" } },
      }),
    /Form\.frames\.ts → \/form → screens\/form\/edit → missing/u,
  );
});
test("наблюдение сохраняет кадр до следующего действия, запись не доказывает результат", () => {
  assert.equal(scenarioKind(flow, 1), "smoke");
  assert.equal(scenarioKind(flow, 3), "assertion");
  assert.equal(scenarioKind(flow), "smoke");
  assert.equal(scenarioKind({ ...flow, kind: "recording" }, 3), "recording");
  assert.equal(scenarioCheckpoint(flow, 1), undefined);
  assert.deepEqual(scenarioCheckpoint(flow, 3), {
    id: "screens/form/edit",
    variant: "large",
    fixture: "long",
  });
  assert.equal(scenarioCheckpoint(flow), undefined);
  assert.throws(
    () => checkScenarios([{ ...flow, kind: "assertion" }]),
    /проверка результата/u,
  );
});
