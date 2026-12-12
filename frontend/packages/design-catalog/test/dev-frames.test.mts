import assert from "node:assert/strict";
import test from "node:test";

import { elementFixture } from "./element-fixture.mts";
import { devFrames } from "../src/dev-frames.mts";
import { designProject } from "../src/project-catalog.mts";

test("Фреймы читаются один раз на поколение и восстанавливаются после отказа", async (t) => {
  const { root, write } = elementFixture(t);
  write(
    "applications/shop/package.json",
    '{"name":"@fixture/shop","type":"module"}',
  );
  const app = designProject(root, "shop");
  const frames = devFrames(app);
  const path = "applications/shop/design/frames/Orders.frames.ts";
  write(path, 'throw new Error("Сломана фикстура")');
  await assert.rejects(frames.read(), /Сломана фикстура/u);
  write(
    path,
    `import { label } from "../../values.ts";
    export default { group: "screens/orders", source: "../../screens/Orders.vue", section: "screens",
      title: label, states: { list: {title:label,props:{}} } }`,
  );
  const values = "applications/shop/values.ts";
  const input = write(values, 'export const label = "Первая"');
  const generation = frames.read();
  assert.equal(generation, frames.read());
  assert.equal((await generation).entries[0]?.descriptor.title, "Первая");
  assert.equal(frames.imported(input), true);
  assert.ok(
    (await generation).sources
      .get("screens/orders/list")
      ?.endsWith("screens/Orders.vue"),
  );
  write(values, 'export const label = "Вторая"');
  frames.invalidate();
  assert.notEqual(generation, frames.read());
  assert.equal((await frames.read()).entries[0]?.descriptor.title, "Вторая");
  frames.invalidate();
  const cancelled = frames.read();
  frames.invalidate();
  const replacement = frames.read();
  await assert.rejects(cancelled, { name: "AbortError" });
  assert.equal(replacement, frames.read());
  assert.equal((await frames.read()).entries[0]?.descriptor.title, "Вторая");
});
