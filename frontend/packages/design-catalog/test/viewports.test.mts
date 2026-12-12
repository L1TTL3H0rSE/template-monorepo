import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

import {
  exactSize,
  projectViewports,
  resolveSize,
  viewportRun,
} from "../src/viewports.ts";
import { componentsPath } from "../src/workspace-config.mts";

const root = resolve(import.meta.dirname, "../../..");
const { breakpoints } = JSON.parse(
  readFileSync(
    join(root, componentsPath(root), "src/design-tokens.json"),
    "utf8",
  ),
);
test("project breakpoints follow the inclusive CSS boundary and keep old URLs", () => {
  const config = projectViewports(breakpoints);
  assert.equal(resolveSize(config, "mobile")?.width, 390);
  assert.equal(resolveSize(config, "desktop")?.width, 1280);
  for (const [name, token] of Object.entries(breakpoints) as [
    string,
    { $value: { value: number } },
  ][]) {
    if (name.startsWith("$")) {
      continue;
    }
    assert.equal(
      resolveSize(config, "bp-" + name)?.width,
      token.$value.value + 1,
    );
  }
  assert.equal(exactSize({ width: 1365, height: 900 }), "1365x900");
  assert.equal(resolveSize(config, "1365x900")?.height, 900);
  for (const bad of [
    "0x0",
    "-1x100",
    "8192x8192",
    "constructor",
    "1x1#script",
  ]) {
    assert.equal(resolveSize(config, bad), undefined);
  }
});
test("presets remain local, boundary runs deduplicate dimensions", () => {
  const tokens = {
    ...breakpoints,
    tablet: { $value: { value: 799, unit: "px" } },
  };
  const local = projectViewports(tokens, {
    breakpoints: [{ name: "tablet", label: "Планшет", height: 936 }],
    presets: [{ id: "planner", label: "План", width: 1920, height: 1080 }],
    initial: "planner",
  });
  assert.equal(local.initial, "planner");
  assert.equal(resolveSize(local, "bp-tablet")?.label, "Планшет");
  assert.equal(resolveSize(local, "bp-tablet")?.height, 936);
  assert.deepEqual(
    viewportRun(local, "boundaries").map((x) => x.width),
    [798, 799, 800],
  );
  assert.equal(viewportRun(local, ["planner", "1920x1080"]).length, 1);
  assert.equal(resolveSize(projectViewports(tokens), "planner"), undefined);
  for (const settings of [
    { initial: "absent" },
    { breakpoints: ["bad"] },
    { breakpoints: ["tablet", "tablet"] },
    { presets: [{ id: "desktop", label: "Занято", width: 44, height: 36 }] },
  ]) {
    assert.throws(
      () => projectViewports(tokens, settings, "app"),
      /app · viewports/u,
    );
  }
});
