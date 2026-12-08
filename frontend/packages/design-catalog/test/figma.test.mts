import assert from "node:assert/strict";
import test from "node:test";

import { coverage } from "../src/catalog/coverage.ts";
import { catalogStates } from "../src/catalog/states.ts";
import { variableCandidates } from "../src/cli/figma-variables.mts";
import { checkFigma, figmaUrl } from "../src/figma.ts";
import { assembleCatalog, withPublication } from "../src/model.ts";

test("Figma: ссылка закрепляет версию, переход к HTML подтверждают оба владельца", () => {
  const ref = {
    file: "abc123",
    node: "45:67",
    variant: "Широкий",
    width: 1920,
    revision: "rev1",
    snapshot: "references/grid.png",
  };
  assert.equal(new URL(figmaUrl(ref)).searchParams.get("version-id"), "rev1");
  const local = figmaUrl({ ...ref, revision: "snapshot-" + "a".repeat(64) });
  assert.equal(new URL(local).searchParams.has("version-id"), false);
  assert.throws(() =>
    checkFigma({ ...ref, snapshot: "references/../secret.png" }),
  );
  const approval = {
    source: "html" as const,
    owner: "design",
    date: "2026-12-08",
    reason: "Приняты обе стороны",
  };
  assert.throws(() => checkFigma({ ...ref, approval }));
  assert.ok(
    checkFigma({ ...ref, approval: { ...approval, behaviorOwner: "product" } }),
  );
  const data = assembleCatalog(
    [
      {
        group: "screens/grid",
        title: "Сетка",
        section: "screens",
        order: 1,
        description: "",
        states: { week: "Неделя" },
        figma: { week: [ref] },
      },
    ],
    [{ id: "screens", title: "Экраны", items: [] }],
  );
  assert.equal(coverage(catalogStates(data.sections)[0]!).snapshots, 1);
  const published = withPublication(
    data,
    { catalog: [], artifacts: {}, frames: ["screens/grid/week"] },
    true,
  );
  assert.equal(coverage(catalogStates(published.sections)[0]!).snapshots, 0);
  assert.ok(!JSON.stringify(published.sections).includes("abc123"));
});
test("Переменные Figma не отождествляют rem и числа без единицы", () => {
  const result = variableCandidates(
    {
      a: {
        name: "gap",
        variableCollectionId: "base",
        resolvedType: "FLOAT",
        valuesByMode: { normal: 1, compact: 2 },
      },
    },
    { gap: { $value: { unit: "rem", value: 1 } }, width: { $value: 1 } },
  );
  assert.equal(result[0]?.candidates[0]?.match, "unit");
  assert.equal(result[0]?.candidates[1]?.match, "value");
  assert.equal(result[1]?.mode, "compact");
  assert.equal(result[1]?.candidates.length, 1);
});
