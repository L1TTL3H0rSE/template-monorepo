import assert from "node:assert/strict";
import { test } from "node:test";

import {
  feedbackPin,
  type FeedbackSurface,
} from "../src/catalog/feedbackFrames.ts";
import { feedbackLink } from "../src/catalog/feedbackLink.ts";
import type { FeedbackThread } from "../src/feedback.ts";

const thread: FeedbackThread = {
  id: "thread",
  status: "open",
  context: {
    showcaseRevision: "revision",
    frame: "screens/profile/edit",
    state: "edit",
    fixture: "taken-name",
    side: "html",
    mode: "wipe",
    viewport: { width: 390, height: 844 },
    point: { x: 0.25, y: 0.5 },
  },
  comments: [],
  createdAt: "2026-12-03",
};

test("direct link keeps the pinned revision and exact compare state", () => {
  const url = new URL(
    feedbackLink(
      "https://design.example/team/catalog/latest/index.html#side=vue",
      thread,
    ),
  );
  assert.equal(url.pathname, "/team/catalog/rev/revision/index.html");
  assert.deepEqual(Object.fromEntries(new URLSearchParams(url.hash.slice(1))), {
    frame: "screens/profile/edit",
    thread: "thread",
    device: "mobile",
    compare: "1",
    mode: "wipe",
    fixture: "taken-name",
  });
});

test("direct link restores the original single view after compare", () => {
  const html = {
    ...thread,
    context: { ...thread.context, mode: "html", fixture: undefined },
  };
  const url = new URL(
    feedbackLink(
      "https://design.example/rev/older/#compare=1&mode=overlay&fixture=unrelated",
      html,
    ),
  );
  assert.equal(url.pathname, "/rev/revision/");
  assert.deepEqual(Object.fromEntries(new URLSearchParams(url.hash.slice(1))), {
    frame: "screens/profile/edit",
    thread: "thread",
    device: "mobile",
    side: "html",
  });
});

test("coordinate fallback follows the scaled iframe and expires at another viewport", () => {
  const surface = {
    frame: {
      clientWidth: 390,
      clientHeight: 844,
      getBoundingClientRect: () => ({
        left: 80,
        top: 100,
        width: 195,
        height: 422,
      }),
    },
  } as FeedbackSurface;
  assert.deepEqual(feedbackPin(surface, thread.context), {
    left: 128.75,
    top: 311,
  });
  assert.equal(
    feedbackPin(surface, {
      ...thread.context,
      viewport: { width: 1280, height: 800 },
    }),
    undefined,
  );
});
