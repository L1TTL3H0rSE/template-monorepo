import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { playgroundDraftHandler } from "../src/playgroundDraft.mts";
import { sha256 } from "../src/snapshot.mts";

test("dev пишет проверенный черновик один раз и сохраняет существующий HTML", async () => {
  const root = await mkdtemp(join(tmpdir(), "opendesign-draft-"));
  const server = createServer(playgroundDraftHandler(root, "web", undefined));
  async function file(path: string, content: string) {
    const target = join(root, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
    return target;
  }
  try {
    await file(
      "applications/web/design.config.ts",
      'export default { id: "web", title: "Test" };',
    );
    await file(
      "packages/components/src/components/Button.vue",
      "<template><button /></template>",
    );
    const descriptor = await file(
      "packages/components/design/frames/Button.frames.ts",
      'export default { source: "../../src/components/Button.vue", group: "components/button", title: "Button", section: "components", primitive: "Button", states: { primary: { title: "Primary", props: { label: "Оригинал" } } } };',
    );
    const prototype = await file(
      "applications/web/opendesign/prototypes/test/index.html",
      "<p>Existing</p>",
    );
    await file(
      "applications/web/opendesign/design-system/catalog.json",
      JSON.stringify({
        components: [
          {
            name: "Button",
            props: [
              { name: "label", control: { kind: "string", options: [] } },
            ],
            slots: [],
          },
        ],
      }),
    );
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const origin = `http://127.0.0.1:${address.port}`;
    const headers = {
      origin,
      referer: origin + "/",
      "content-type": "application/json",
      "x-opendesign-draft": "1",
    };
    const fingerprint = (file: string) =>
      fetch(origin, {
        method: "POST",
        headers,
        body: JSON.stringify({ kind: "draft-hash", file }),
      });
    const current = await fingerprint("prototypes/test/index.html");
    assert.deepEqual(await current.json(), { hash: sha256("<p>Existing</p>") });
    for (const path of [
      "prototypes/test/../../.env",
      "prototypes/../app/index.html",
      "design-system/components.html",
      "prototypes/note.md",
    ]) {
      assert.equal((await fingerprint(path)).status, 422);
    }
    const experiment = JSON.stringify({
      version: 1,
      project: "web",
      revision: "dev",
      frame: "components/button/primary",
      values: { label: "Эксперимент" },
      slots: {},
    });
    const common = { title: "Черновик", experiment };
    const send = async (data: object, allowedOrigin = origin) => {
      const response = await fetch(origin, {
        method: "POST",
        headers: { ...headers, origin: allowedOrigin },
        body: JSON.stringify({ ...common, ...data }),
      });
      return { status: response.status, body: await response.json() };
    };

    const state = { kind: "state", slug: "prototype-state" };
    for (const referer of [
      "",
      origin + "/__design__/prototypes/orders/index.html",
      origin + "/frame.html",
      "https://example.test/",
    ]) {
      const attempt = await fetch(origin, {
        method: "POST",
        headers: { ...headers, referer },
        body: JSON.stringify({ ...state, ...common, operation: "prepare" }),
      });
      assert.equal(attempt.status, 403);
    }
    assert.equal(
      (await send({ ...state, operation: "prepare" }, "http://example.test"))
        .status,
      403,
    );
    const old = await send({ ...state, operation: "prepare" });
    assert.equal(old.status, 200);
    assert.match(old.body.diff, /Эксперимент/u);
    await writeFile(descriptor, (await readFile(descriptor, "utf8")) + "\n");
    assert.equal(
      (
        await send({
          ...state,
          operation: "write",
          expected: old.body.expected,
        })
      ).status,
      409,
    );
    const next = await send({ ...state, operation: "prepare" });
    const saved = await send({
      ...state,
      operation: "write",
      expected: next.body.expected,
    });
    assert.equal(saved.status, 201);
    const written = join(root, saved.body.path);
    const original = await readFile(written, "utf8");
    assert.equal(
      (
        await send({
          ...state,
          operation: "write",
          expected: next.body.expected,
        })
      ).status,
      422,
    );
    assert.equal(await readFile(written, "utf8"), original);

    const attach = {
      kind: "link",
      slug: "prototype-link",
      artifact: "prototypes/test/index.html",
    };
    const link = await send({ ...attach, operation: "prepare" });
    assert.equal(link.status, 200);
    const linked = await send({
      ...attach,
      operation: "write",
      expected: link.body.expected,
    });
    assert.equal(linked.status, 201);
    assert.equal(
      JSON.parse(await readFile(join(root, linked.body.path), "utf8"))
        .prototype,
      attach.artifact,
    );
    assert.equal(await readFile(prototype, "utf8"), "<p>Existing</p>");
    const cliLink = { ...attach, slug: "prototype-cli-link" };
    const prepared = await send({ ...cliLink, operation: "prepare" });
    const draftFile = await file(
      "playground.draft.json",
      JSON.stringify({
        ...common,
        ...cliLink,
        operation: "write",
        expected: prepared.body.expected,
      }),
    );
    const cli = fileURLToPath(
      new URL("../src/playgroundDraftCli.mts", import.meta.url),
    );
    const args = [cli, "--app", "web", "--file", draftFile];
    const preview = JSON.parse(
      execFileSync(process.execPath, args, { cwd: root, encoding: "utf8" }),
    );
    assert.match(preview.diff, /prototype-cli-link/u);
    const writtenCli = JSON.parse(
      execFileSync(process.execPath, [...args, "--write"], {
        cwd: root,
        encoding: "utf8",
      }),
    );
    assert.equal(
      JSON.parse(await readFile(join(root, writtenCli.path), "utf8")).prototype,
      attach.artifact,
    );
    assert.equal(await readFile(prototype, "utf8"), "<p>Existing</p>");
    assert.equal(
      (
        await send({
          ...attach,
          operation: "prepare",
          artifact: "prototypes/../index.html",
        })
      ).status,
      422,
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
});
