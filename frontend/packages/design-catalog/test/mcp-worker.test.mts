import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

import { readInWorker } from "../src/cli/mcp-worker.mts";

test("формат stdin родительского dev-сервера не наследуется файловым воркером", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "opendesign-input-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = pathToFileURL(join(dir, "probe.mts"));
  writeFileSync(
    file,
    'import { parentPort } from "node:worker_threads";parentPort!.postMessage({ok:true});',
  );
  const loader = new URL("../src/cli/mcp-worker.mts", import.meta.url);
  for (const args of [["--input-type=module"], ["--input-type", "module"]]) {
    const result = execFileSync(process.execPath, args, {
      encoding: "utf8",
      input: `import {readInWorker} from "${loader}"; console.log((await readInWorker(new URL("${file}"),{},AbortSignal.timeout(5000))).ok)`,
      timeout: 10_000,
    });
    assert.equal(result.trim(), "true");
  }
});

test("MCP прерывает зависший дескриптор, закрывает таймер и видит новые исходники", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "opendesign-worker-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = pathToFileURL(join(dir, "Demo.frames.mts"));
  const ticks = new Int32Array(new SharedArrayBuffer(4));
  const read = (signal = AbortSignal.timeout(5000)) =>
    readInWorker(file, ticks, signal);
  const imports =
    'import { parentPort, workerData } from "node:worker_threads";';
  writeFileSync(
    file,
    imports +
      "Atomics.store(workerData, 0, 1); Atomics.wait(workerData, 0, 1);",
  );
  await assert.rejects(read(AbortSignal.timeout(1500)), {
    name: "TimeoutError",
  });
  assert.ok(Atomics.load(ticks, 0) > 0);

  writeFileSync(
    file,
    imports +
      "setInterval(() => parentPort.postMessage({ n: Atomics.add(workerData, 0, 1) }), 5);",
  );
  const before = Atomics.load(ticks, 0);
  assert.deepEqual(await read(), { n: before });
  const after = Atomics.load(ticks, 0);
  await delay(80);
  assert.equal(Atomics.load(ticks, 0), after);
  writeFileSync(file, imports + "parentPort.postMessage({ n: 0 });");
  assert.deepEqual(await read(), { n: 0 });
});

test("MCP ограничивает параллельность и освобождает все места после отмены и ошибки", async () => {
  const controller = new AbortController();
  const busy = new URL("data:text/javascript,setInterval(()=>{},1000)");
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(5000),
  ]);
  const reads = Array.from({ length: 4 }, () =>
    assert.rejects(readInWorker(busy, {}, signal), { name: "AbortError" }),
  );
  try {
    await assert.rejects(readInWorker(busy, {}, signal), /Каталог занят/u);
  } finally {
    controller.abort();
    await Promise.all(reads);
  }
  await assert.rejects(readInWorker(busy, {}, signal), { name: "AbortError" });
  for (const [source, expected] of [
    ["throw new Error('test')", /test/u],
    ["process.exit(2)", /без ответа: 2/u],
  ] as const) {
    await assert.rejects(
      readInWorker(
        new URL("data:text/javascript," + encodeURIComponent(source)),
        {},
        AbortSignal.timeout(5000),
      ),
      expected,
    );
  }
  const ready = new URL(
    "data:text/javascript," +
      encodeURIComponent(
        'import { parentPort } from "node:worker_threads"; parentPort.postMessage({ ready: true });',
      ),
  );
  const results = await Promise.all(
    Array.from({ length: 4 }, () =>
      readInWorker(ready, {}, AbortSignal.timeout(5000)),
    ),
  );
  assert.ok(results.every((result) => "ready" in result && result.ready));
});
