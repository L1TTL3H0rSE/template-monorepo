import type { LiveSession, LiveSnapshot } from "../liveClient";
import { liveHeader, liveResource } from "../liveProtocol";

function send(operation: string, value: unknown, signal?: AbortSignal) {
  return fetch(new URL(liveResource + "/" + operation, document.baseURI), {
    method: "POST",
    headers: { [liveHeader]: "1", "Content-Type": "application/json" },
    body: JSON.stringify(value),
    credentials: "omit",
    redirect: "error",
    keepalive: operation === "revoke",
    signal,
  });
}

export async function connectLive(
  identity: LiveSession,
  signal: AbortSignal,
  onCode: (code: string) => void,
  inspect: () => LiveSnapshot,
) {
  signal.throwIfAborted();
  const { app, session } = identity;
  const revoke = () => {
    void send("revoke", { app, session }).catch(() => undefined);
  };
  signal.addEventListener("abort", revoke, { once: true });
  let answered = false;
  try {
    const stream = await send("connect", identity, signal);
    if (!stream.ok || !stream.body) {
      return false;
    }
    const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
    let remaining = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        return false;
      }
      remaining += value;
      if (remaining.length > 1024) {
        return false;
      }
      const lines = remaining.split("\n");
      remaining = lines.pop()!;
      for (const line of lines) {
        signal.throwIfAborted();
        const { code, challenge } = JSON.parse(line);
        if (typeof code === "string" && /^[a-f0-9]{32}$/u.test(code)) {
          onCode(code);
        } else if (
          typeof challenge === "string" &&
          /^[a-f0-9-]{36}$/u.test(challenge)
        ) {
          const response = await send(
            "answer",
            { challenge, snapshot: inspect() },
            signal,
          );
          answered = response.ok;
          return answered;
        } else {
          return false;
        }
      }
    }
  } finally {
    signal.removeEventListener("abort", revoke);
    if (!answered && !signal.aborted) {
      revoke();
    }
  }
}
