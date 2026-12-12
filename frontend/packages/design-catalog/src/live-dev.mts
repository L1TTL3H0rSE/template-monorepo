import { randomBytes, randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

import { z } from "zod";

import { isLocalShowcase } from "./accessibility-dev.mts";
import { liveSession, liveSnapshot, type LiveSession } from "./liveClient.ts";
import {
  handoffLabel,
  handoffSeconds,
  liveHeader,
  liveSeconds,
} from "./liveProtocol.ts";

type Connection = {
  identity: LiveSession;
  browser: ServerResponse;
  code?: string;
  challenge?: string;
  client?: ServerResponse;
  timer: NodeJS.Timeout;
};

const claim = z.strictObject({
  app: z.string(),
  code: z.string().regex(/^[a-f0-9]{32}$/u),
});
const release = z.strictObject({ app: z.string(), session: z.uuid() });
const answer = z.strictObject({ challenge: z.uuid(), snapshot: liveSnapshot });
const listen = z.strictObject({
  app: z.string(),
  label: z.string().regex(handoffLabel),
});
const transfer = z.strictObject({
  app: z.string(),
  session: z.uuid(),
  task: z.string().regex(/^[a-f0-9]{64}$/u),
});

async function payload(req: IncomingMessage): Promise<unknown> {
  let text = "";
  req.setEncoding("utf8");
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 32_768) {
      return;
    }
  }
  return JSON.parse(text);
}

function deny(res: ServerResponse, status = 403) {
  if (!res.destroyed && !res.writableEnded) {
    res
      .writeHead(status)
      .end(JSON.stringify({ error: "Нет доступа к живому фрейму." }));
  }
}

export function liveInspectionHandler(
  app: string,
  base: string,
  available: (identity: LiveSession) => Promise<boolean>,
  lifetime = liveSeconds * 1000,
) {
  const active = new Map<string, Connection>();
  // Клиент получает только ID после явного выбора в витрине. При отмене
  // запроса или перезапуске сервера получать следующую задачу некому.
  const recipients = new Map<
    string,
    { label: string; finish: (task?: string) => void }
  >();
  const expire = (connection: Connection) => {
    const { identity, timer, browser, client } = connection;
    if (active.get(identity.session) !== connection) {
      return;
    }
    active.delete(identity.session);
    clearTimeout(timer);
    if (!browser.writableEnded && !browser.destroyed) {
      browser.end();
    }
    if (client) {
      deny(client, 410);
    }
  };
  const revokeAll = () => {
    for (const recipient of recipients.values()) {
      recipient.finish();
    }
    for (const connection of active.values()) {
      expire(connection);
    }
  };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store, no-transform");
    const protocol =
      "encrypted" in req.socket && req.socket.encrypted ? "https:" : "http:";
    const origin = protocol + "//" + req.headers.host;
    const inspect = req.url === "/inspect";
    if (
      req.method !== "POST" ||
      req.headers[liveHeader] !== "1" ||
      req.headers["content-type"] !== "application/json" ||
      !["127.0.0.1", "::ffff:127.0.0.1", "::1"].includes(
        req.socket.remoteAddress ?? "",
      ) ||
      !URL.canParse(origin) ||
      !isLocalShowcase(new URL(origin)) ||
      (inspect || req.url === "/receive-task"
        ? req.headers.origin !== undefined ||
          req.headers["sec-fetch-site"] !== undefined
        : req.headers.origin !== origin)
    ) {
      return deny(res);
    }
    const body = await payload(req).catch(() => undefined);
    if (req.url === "/receive-task") {
      const request = listen.safeParse(body);
      if (!request.success || request.data.app !== app || res.destroyed) {
        return deny(res);
      }
      const { label } = request.data;
      if (
        recipients.size >= 4 ||
        [...recipients.values()].some((r) => r.label === label)
      ) {
        return deny(res, 409);
      }
      const session = randomUUID();
      const timer = setTimeout(
        () => finish(),
        Math.min(lifetime, handoffSeconds * 1000),
      ).unref();
      function finish(task?: string) {
        if (!recipients.delete(session)) {
          return;
        }
        clearTimeout(timer);
        if (task) {
          res.end(JSON.stringify({ app, task }));
        } else {
          deny(res, 410);
        }
      }
      recipients.set(session, { label, finish });
      res.once("close", () => finish());
      return;
    }
    if (
      req.url === "/connect" ||
      req.url === "/recipients" ||
      req.url === "/send-task"
    ) {
      const referrer = req.headers.referer;
      if (
        !referrer ||
        !URL.canParse(referrer) ||
        new URL(referrer).origin !== origin ||
        ![base, base + "index.html"].includes(new URL(referrer).pathname)
      ) {
        return deny(res);
      }
      if (req.url === "/recipients") {
        const request = z.strictObject({ app: z.literal(app) }).safeParse(body);
        if (!request.success) {
          return deny(res);
        }
        res.end(
          JSON.stringify(
            [...recipients].map(([session, { label }]) => ({ session, label })),
          ),
        );
        return;
      }
      if (req.url === "/send-task") {
        const request = transfer.safeParse(body);
        if (!request.success || request.data.app !== app) {
          return deny(res);
        }
        const recipient = recipients.get(request.data.session);
        if (!recipient) {
          return deny(res, 410);
        }
        recipient.finish(request.data.task);
        res.writeHead(204).end();
        return;
      }
      const identity = liveSession.safeParse(body);
      if (
        !identity.success ||
        identity.data.app !== app ||
        !(await available(identity.data).catch(() => false)) ||
        res.destroyed ||
        active.size >= 32 ||
        active.has(identity.data.session)
      ) {
        return deny(res);
      }
      const connection: Connection = {
        browser: res,
        identity: identity.data,
        code: randomBytes(16).toString("hex"),
        timer: setTimeout(() => expire(connection), lifetime).unref(),
      };
      active.set(identity.data.session, connection);
      res.once("close", () => {
        if (!connection.client) {
          expire(connection);
        }
      });
      res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
      res.write(JSON.stringify({ code: connection.code }) + "\n");
      return;
    }
    if (inspect) {
      const request = claim.safeParse(body);
      if (!request.success || request.data.app !== app) {
        return deny(res);
      }
      const connection = [...active.values()].find(
        (item) => item.code === request.data.code,
      );
      if (!connection || connection.browser.destroyed) {
        return deny(res, 410);
      }
      // Код расходуется до ожидания ответа вкладки. Новое состояние
      // запрашивается у неё один раз, снимки на сервере не хранятся.
      delete connection.code;
      connection.challenge = randomUUID();
      connection.client = res;
      res.once("close", () => expire(connection));
      clearTimeout(connection.timer);
      connection.timer = setTimeout(() => expire(connection), 8_000).unref();
      connection.browser.end(
        JSON.stringify({ challenge: connection.challenge }) + "\n",
      );
      return;
    }
    if (req.url === "/revoke") {
      const request = release.safeParse(body);
      if (!request.success || request.data.app !== app) {
        return deny(res);
      }
      const connection = active.get(request.data.session);
      if (connection) {
        expire(connection);
      }
      res.writeHead(204).end();
      return;
    }
    if (req.url === "/answer") {
      const result = answer.safeParse(body);
      if (!result.success) {
        return deny(res);
      }
      const { challenge, snapshot } = result.data;
      const connection = active.get(snapshot.session);
      if (
        !connection?.client ||
        challenge !== connection.challenge ||
        snapshot.app !== app ||
        snapshot.frame !== connection.identity.frame ||
        snapshot.mount !== connection.identity.mount ||
        snapshot.side !== connection.identity.side ||
        !snapshot.viewport ||
        !snapshot.events ||
        !snapshot.visible
      ) {
        return deny(res);
      }
      connection.client.end(JSON.stringify(snapshot));
      expire(connection);
      res.writeHead(204).end();
      return;
    }
    deny(res, 404);
  };
  return { handle, revokeAll };
}
