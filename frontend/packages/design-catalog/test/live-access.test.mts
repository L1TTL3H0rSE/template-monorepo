import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test, { type TestContext } from "node:test";

import { liveInspectionHandler } from "../src/live-dev.mts";
import { requestLiveInspection, type LiveSession } from "../src/liveClient.ts";
import { liveHeader, liveResource } from "../src/liveProtocol.ts";

async function setup(t: TestContext, lifetime?: number) {
  const live = liveInspectionHandler(
    "web",
    "/",
    async ({ frame }) => frame === "screens/profile/view",
    lifetime,
  );
  const server = createServer((req, res) => {
    req.url = req.url?.replace("/" + liveResource, "");
    void live.handle(req, res);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  t.after(() => {
    live.revokeAll();
    server.closeAllConnections();
    server.close();
  });
  const identity: LiveSession = {
    app: "web",
    frame: "screens/profile/view",
    side: "vue",
    session: randomUUID(),
    mount: randomUUID(),
  };
  const send = (method: string, value: unknown, origin = base) =>
    fetch(base + "/" + liveResource + "/" + method, {
      method: "POST",
      headers: {
        [liveHeader]: "1",
        "Content-Type": "application/json",
        Origin: origin,
        Referer: base + "/",
      },
      body: JSON.stringify(value),
    });
  const inspect = (code: string, app = "web") =>
    requestLiveInspection(base, app, code, AbortSignal.timeout(3000));
  async function connect() {
    const response = await send("connect", identity);
    assert.equal(response.status, 200);
    const reader = response.body!.getReader();
    async function read() {
      const { value } = await reader.read();
      return JSON.parse(new TextDecoder().decode(value));
    }
    return { code: (await read()).code, read };
  }
  const receive = (label: string, app = "web", signal?: AbortSignal) =>
    fetch(base + "/" + liveResource + "/receive-task", {
      method: "POST",
      headers: { [liveHeader]: "1", "Content-Type": "application/json" },
      body: JSON.stringify({ app, label }),
      signal,
    });
  const waiting = async (count: number) => {
    for (let i = 0; i < 80; i++) {
      const recipients = await (
        await send("recipients", { app: "web" })
      ).json();
      if (recipients.length === count) {
        return recipients;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error("Список подключений не обновился.");
  };
  return { send, inspect, connect, identity, live, receive, waiting };
}

test("Передать ID можно только выбранному клиенту этого проекта один раз", async (t) => {
  const { receive, waiting, send, live } = await setup(t);
  const app = "web";
  const label = "Витрина-42";
  const task = "a".repeat(64);
  assert.equal((await receive(label, "portal")).status, 403);
  assert.equal((await receive("bad/script")).status, 403);
  assert.equal((await send("receive-task", { app, label })).status, 403);
  const agent = receive(label);
  const [{ session }] = await waiting(1);
  assert.equal((await receive(label)).status, 409);
  const second = receive("Другой");
  await waiting(2);
  const request = { app, session, task };
  assert.equal(
    (await send("send-task", request, "https://outside.test")).status,
    403,
  );
  assert.equal(
    (await send("send-task", { ...request, app: "billing" })).status,
    403,
  );
  assert.equal(
    (await send("send-task", { ...request, goal: "Не пересылать" })).status,
    403,
  );
  assert.equal((await send("send-task", request)).status, 204);
  assert.deepEqual(await (await agent).json(), { app, task });
  assert.equal((await send("send-task", request)).status, 410);
  const [unselected] = await waiting(1);
  assert.equal(unselected.label, "Другой");
  live.revokeAll();
  assert.equal((await second).status, 410);
  await waiting(0);
});

test("Истёкшая или отменённая заявка не получает задачу при повторе метки", async (t) => {
  const { receive, waiting, send } = await setup(t, 350);
  const client = new AbortController();
  const cancelled = receive("Чат", "web", client.signal);
  const [{ session }] = await waiting(1);
  client.abort();
  await assert.rejects(cancelled, { name: "AbortError" });
  await waiting(0);
  const next = receive("Чат");
  const [newClient] = await waiting(1);
  assert.notEqual(newClient.session, session);
  assert.equal(
    (await send("send-task", { app: "web", session, task: "a".repeat(64) }))
      .status,
    410,
  );
  assert.equal((await next).status, 410);
  await waiting(0);
});

test("Один код читает только выбранный mount, скрытые значения и чужая сессия отвергаются", async (t) => {
  const { identity, connect, inspect, send } = await setup(t);
  assert.equal(
    (await send("connect", identity, "https://example.test")).status,
    403,
  );
  assert.equal(
    (await send("connect", { ...identity, frame: "screens/other/view" }))
      .status,
    403,
  );
  const { code, read } = await connect();
  assert.equal((await send("inspect", { app: "web", code })).status, 403);
  await assert.rejects(inspect(code, "other"));
  const waiting = inspect(code);
  const { challenge } = await read();
  await assert.rejects(inspect(code));
  const snapshot = {
    ...identity,
    viewport: { width: 390, height: 844 },
    mode: "live",
    revision: 3,
    focus: { role: "textbox", edited: true },
    events: { click: 2, input: 1, change: 0, submit: 0, keydown: 0 },
    dialogs: 1,
    visible: [],
  };
  for (const change of [
    { mount: randomUUID() },
    { session: randomUUID() },
    { side: "nuxt" },
    { frame: "screens/profile/edit" },
    { observedFrame: "screens/profile/private-token" },
    { screenshot: "data:image/jpeg;base64,abc" },
    { cookie: "secret" },
    { focus: { role: "textbox", value: "private" } },
    { focus: { role: "textbox", element: "password" } },
  ]) {
    const response = await send("answer", {
      challenge,
      snapshot: { ...snapshot, ...change },
    });
    assert.equal(response.status, 403);
  }
  assert.equal((await send("answer", { challenge, snapshot })).status, 204);
  assert.deepEqual(await waiting, snapshot);
  await assert.rejects(inspect(code));
});

test("Отзыв, смена фрейма и истечение срока отменяют ожидающее чтение", async (t) => {
  const { identity, connect, inspect, send, live } = await setup(t);
  const first = await connect();
  const waiting = assert.rejects(inspect(first.code));
  await first.read();
  await send("revoke", { app: "web", session: identity.session });
  await waiting;
  const second = await connect();
  live.revokeAll();
  await assert.rejects(inspect(second.code));
  const expired = await setup(t, 30);
  const third = await expired.connect();
  await assert.rejects(third.read());
  await assert.rejects(expired.inspect(third.code));
});
