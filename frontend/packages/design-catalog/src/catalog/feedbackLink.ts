import {
  feedbackFrame,
  type FeedbackStatus,
  type FeedbackThread,
} from "../feedback.ts";
import { exactSize } from "../viewports.ts";

export const statusNames: Record<FeedbackStatus, string> = {
  open: "Открыт",
  "in-progress": "В работе",
  resolved: "Решён",
};

export function feedbackLink(current: string, thread: FeedbackThread) {
  const { context } = thread;
  const url = new URL(current);
  const revision = "/rev/" + context.showcaseRevision;
  url.pathname = url.pathname
    .replace(/\/latest(?=\/|$)/u, revision)
    .replace(/\/rev\/[^/]+(?=\/|$)/u, revision);
  url.search = "";
  url.username = "";
  url.password = "";
  const params = new URLSearchParams();
  params.set("frame", feedbackFrame(context));
  params.set("thread", thread.id);
  params.set("device", exactSize(context.viewport));
  if (
    context.mode === "compare" ||
    context.mode === "side" ||
    context.mode === "overlay" ||
    context.mode === "wipe"
  ) {
    params.set("compare", "1");
    params.set("mode", context.mode === "compare" ? "side" : context.mode);
    params.delete("side");
  } else {
    params.delete("compare");
    params.delete("mode");
    params.set("side", context.side);
  }
  if (context.fixture) {
    params.set("fixture", context.fixture);
  } else {
    params.delete("fixture");
  }
  url.hash = params.toString();
  return url.href;
}
