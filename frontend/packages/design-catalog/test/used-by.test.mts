import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { usageIndex } from "../src/cli/used-by.mts";

test("used_by находит компонент по Nuxt-алиасу при незавершённом соседнем SFC", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "opendesign-usage-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const components = join(root, "packages/components");
  const app = join(root, "applications/shop/app/components");
  const frames = join(root, "applications/shop/design/frames");
  await mkdir(frames, { recursive: true });
  await mkdir(components, { recursive: true });
  await mkdir(app, { recursive: true });
  await writeFile(join(components, "package.json"), '{"name":"@shop/ui"}');
  await writeFile(join(app, "Chip.vue"), "<template><span /></template>");
  await writeFile(
    join(frames, "Chip.frames.ts"),
    'export default { source: "../../app/components/Chip.vue", group: "components/chip", states: { default: "Обычный" } };',
  );
  await writeFile(
    join(app, "Cart.vue"),
    [
      '<script setup lang="ts">',
      'import Tag from "~/components/Chip.vue";',
      'import type { Chip } from "@shop/ui";',
      "</script><template><Tag /></template>",
    ].join("\n"),
  );
  await writeFile(
    join(app, "Draft.vue"),
    '<script setup lang="ts">const pending = ;</script>',
  );
  const { imports, unreadable } = usageIndex(
    root,
    { group: "components/chip", primitive: "Chip" },
    [],
  );
  assert.deepEqual(imports, [
    {
      basis: "vue-import",
      file: "applications/shop/app/components/Cart.vue",
      binding: "Tag",
      line: 2,
    },
  ]);
  assert.deepEqual(unreadable, ["applications/shop/app/components/Draft.vue"]);
});
