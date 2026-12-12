import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import {
  DesignWriteConflict,
  designWriteExpected,
  withDesignWrite,
} from "../src/designWrite.mts";

function workspace(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "design-write-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of [
    "applications/web/fixtures",
    "applications/billing/fixtures",
    "packages/components/src",
  ]) {
    mkdirSync(join(root, dir), { recursive: true });
  }
  return root;
}

test("запись привязана к рабочей копии, данным приложения, общим токенам и действию", (t) => {
  const root = workspace(t);
  const other = workspace(t);
  const payload = { slug: "orders" };
  const files = ["source.html"];
  const expected = designWriteExpected(root, "web", payload, files);
  const write = () =>
    withDesignWrite(root, "web", payload, expected, () => true, files);
  assert.notEqual(expected, designWriteExpected(other, "web", payload, files));
  assert.notEqual(
    expected,
    designWriteExpected(root, "web", { slug: "profile" }, files),
  );
  writeFileSync(join(root, "applications/billing/fixtures/orders.json"), "{}");
  assert.equal(write(), true);
  for (const path of [
    "applications/web/fixtures/orders.json",
    "packages/components/src/design-tokens.json",
    ...files,
  ]) {
    const file = join(root, path);
    writeFileSync(file, "{}");
    assert.throws(write, DesignWriteConflict);
    rmSync(file);
    assert.equal(write(), true);
  }
});

test("две операции в одном приложении не пересекаются, другая рабочая копия свободна", (t) => {
  const root = workspace(t);
  const other = workspace(t);
  const expected = designWriteExpected(root, "web", {});
  const second = designWriteExpected(other, "web", {});
  withDesignWrite(root, "web", {}, expected, () => {
    assert.throws(
      () => withDesignWrite(root, "web", {}, expected, () => true),
      /Уже выполняется/u,
    );
    assert.equal(
      withDesignWrite(other, "web", {}, second, () => true),
      true,
    );
  });
});

test("после прерывания процесса следующая запись восстанавливает блокировку", (t) => {
  const root = workspace(t);
  const expected = designWriteExpected(root, "web", {});
  const source = JSON.stringify(
    new URL("../src/designWrite.mts", import.meta.url).href,
  );
  const script =
    "import { withDesignWrite } from " +
    source +
    ";withDesignWrite(process.cwd(),'web',{},process.argv[1],()=>process.exit(29));";
  const failed = spawnSync(
    process.execPath,
    ["--input-type=module", "--eval", script, expected],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(failed.status, 29, failed.stderr);
  const lock = join(root, ".cache/opendesign/web.write");
  assert.ok(existsSync(lock));
  assert.equal(
    withDesignWrite(root, "web", {}, expected, () => true),
    true,
  );
  assert.ok(!existsSync(lock));
});
