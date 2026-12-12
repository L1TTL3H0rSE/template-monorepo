import assert from "node:assert/strict";
import { appendFileSync, readFileSync, renameSync, symlinkSync } from "node:fs";
import { dirname } from "node:path";
import test from "node:test";

import { elementFixture } from "./element-fixture.mts";
import { htmlBinding, vueBinding } from "../src/authoring/element-bindings.mts";
import { elementSource } from "../src/authoring/element.mts";
import { tokenConsumers } from "../src/authoring/token-consumers.mts";
import { DesignWriteConflict } from "../src/designWrite.mts";

test("Правка ограничена выбранным HTML, начальным состоянием, токеном и версией", (t) => {
  const { root, html, target, change } = elementFixture(t);
  const request = (body: unknown) => elementSource(root, "shop", body);
  const info = request({ ...target, operation: "read" });
  assert.ok("source" in info);
  assert.deepEqual(info.vue, { tag: "button", line: 2 });
  assert.equal(info.stateEntry, "list");
  assert.equal(info.html?.line, 8);
  assert.deepEqual(info.states, [
    "screens/orders/list",
    "screens/orders/empty",
  ]);
  const preview = { ...change, operation: "prepare", source: info.source };
  const draft = request(preview);
  assert.ok("expected" in draft && draft.expected && draft.diff);
  assert.match(draft.diff, /\[data-design-entry="list"\]/u);
  assert.doesNotMatch(readFileSync(html, "utf8"), /data-design-spacing/u);
  const apply = { ...preview, operation: "write", expected: draft.expected };
  for (const fields of [
    { scope: "instance" },
    { property: "gap" },
    { marker: "edit-order" },
    { token: "spacing-04" },
    { frame: "screens/orders/empty", entry: "empty" },
    { file: "../../outside" },
    { token: "spacing-07" },
    { property: "display" },
    { scope: "token" },
  ]) {
    assert.throws(() => request({ ...apply, ...fields }));
  }
  appendFileSync(html, "\n<!-- Правка автора -->");
  assert.throws(() => request(apply), DesignWriteConflict);
  assert.match(readFileSync(html, "utf8"), /Правка автора/u);
  const dir = dirname(html);
  renameSync(dir, dir + "-outside");
  symlinkSync(dir + "-outside", dir, "junction");
  assert.throws(() => request(apply));
  assert.doesNotMatch(readFileSync(html, "utf8"), /data-design-spacing/u);
});

test("Повторные элементы, шаблоны и вычисляемые выражения не становятся точной привязкой", () => {
  const marker = { marker: "send" };
  const button = '<button data-design-element="send"></button>';
  const doc = "<html><head></head><body>";
  assert.equal(htmlBinding(doc + button + button, marker).editable, false);
  assert.equal(
    htmlBinding(doc + "<template>" + button + "</template>", marker).editable,
    false,
  );
  assert.equal(
    vueBinding(
      `<template><Button v-design-frame="{element: key}"/></template>`,
      marker,
    ),
    undefined,
  );
  const first = htmlBinding(doc + button, marker).change("gap", "spacing-06");
  const next = htmlBinding(first, marker).change("gap", "spacing-04");
  assert.equal(next.match(/data-design-spacing/gu)?.length, 1);
  assert.doesNotMatch(next, /spacing-06/u);
});

test("Индекс переменной связывает HTML и Vue выбранного проекта без соседних кадров", (t) => {
  const { root, write } = elementFixture(t);
  write(
    "applications/portal/design.config.ts",
    'export default {id:"portal",title:"Портал"}',
  );
  write(
    "applications/portal/app/index.css",
    ".panel{ gap:var(--spacing-06); }",
  );
  const impact = tokenConsumers(root, "shop", ["spacing-04", "spacing-06"]);
  assert.deepEqual(impact.applications, ["portal", "shop"]);
  assert.equal(impact.direct.length, 3);
  assert.ok(impact.vue.includes("screens/orders/list"));
  assert.ok(impact.html.includes("screens/orders/list"));
  assert.equal(impact.frames.length, 2);
  assert.deepEqual(tokenConsumers(root, "shop", "spacing-0").direct, []);
});
