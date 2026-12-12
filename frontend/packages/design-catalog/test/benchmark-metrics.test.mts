import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout } from "node:timers/promises";

import {
  checkBudgets,
  distribution,
  elapsed,
  summarize,
} from "../scripts/benchmark-metrics.mts";

test("Медиана и разброс считаются на одинаковых прогонах, p95 требует 20 повторов", () => {
  const sparse = summarize("board", [{ openMs: 8 }, { openMs: 3 }]);
  assert.deepEqual(sparse["board.openMs"], {
    n: 2,
    min: 3,
    median: 5.5,
    max: 8,
    spread: 5,
    p95: undefined,
  });
  checkBudgets(sparse, { "board.openMs": { median: 5.5, max: 8 } });
  assert.throws(
    () => checkBudgets(sparse, { "board.openMs": { p95: 8 } }),
    /повторов/u,
  );
  assert.throws(
    () => checkBudgets(sparse, { "catalog.openMs": { max: 8 } }),
    /Нет замера/u,
  );
  assert.throws(() => checkBudgets(sparse, { "board.openMs": { p90: 7 } }));
  assert.equal(
    distribution(Array.from({ length: 20 }, (_, i) => 20 - i)).p95,
    19,
  );
});

test("Искусственная пауза превышает явно заданный бюджет", async () => {
  const switchMs = await elapsed(() => setTimeout(40));
  assert.throws(
    () =>
      checkBudgets(summarize("catalog.50", [{ switchMs }]), {
        "catalog.50.switchMs": { median: 5 },
      }),
    /catalog\.50\.switchMs\.median = \d+ > 5/u,
  );
});
