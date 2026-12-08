export type FixtureSelection = Record<string, unknown>;

export interface FixtureRequest {
  width: number;
  height: number;
  selection: FixtureSelection;
  step?: string;
}

type Payload =
  | { type: "hello" }
  | { type: "apply"; revision: number; request: FixtureRequest }
  | { type: "ready"; revision: number }
  | { type: "selection"; revision: number; selection: FixtureSelection }
  | { type: "error"; revision: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    (Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null)
  );
}

function size(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

export function fixtureMessage(
  event: MessageEvent<unknown>,
  source: Window | null | undefined,
  origin: string,
  frame: string,
  channel: string | null,
): Payload | undefined {
  const { data } = event;
  if (
    !source ||
    event.source !== source ||
    event.origin !== origin ||
    !channel ||
    !isRecord(data) ||
    data.protocol !== "opendesign-fixture" ||
    data.frame !== frame ||
    data.channel !== channel
  ) {
    return;
  }
  if (data.type === "hello") {
    return { type: "hello" };
  }
  const { revision } = data;
  if (
    typeof revision !== "number" ||
    !Number.isSafeInteger(revision) ||
    revision < 1
  ) {
    return;
  }
  if (data.type === "apply") {
    const request = data.request;
    if (
      !isRecord(request) ||
      !size(request.width) ||
      !size(request.height) ||
      !isRecord(request.selection) ||
      (request.step !== undefined && typeof request.step !== "string")
    ) {
      return;
    }
    return {
      type: "apply",
      revision,
      request: {
        width: request.width,
        height: request.height,
        selection: request.selection,
        ...(request.step === undefined ? {} : { step: request.step }),
      },
    };
  }
  if (data.type === "ready" || data.type === "error") {
    return { type: data.type, revision };
  }
  if (data.type === "selection" && isRecord(data.selection)) {
    return { type: "selection", revision, selection: data.selection };
  }
}

export function sendFixture(
  target: Window,
  frame: string,
  channel: string,
  payload: Payload,
) {
  target.postMessage(
    { ...payload, protocol: "opendesign-fixture", frame, channel },
    location.origin,
  );
}
