import assert from "node:assert/strict";
import { test } from "node:test";

import {
  feedbackPin,
  usesDocumentScroll,
  type FeedbackSurface,
} from "../src/catalog/feedbackFrames.ts";
import { feedbackLink } from "../src/catalog/feedbackLink.ts";
import { feedbackSource, type FeedbackThread } from "../src/feedback.ts";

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
    scroll: { x: 0, y: 100 },
  },
  comments: [],
  createdAt: "2026-12-03",
};

test("ссылки для обсуждения не содержат параметров доступа и данных чужой сцены", () => {
  assert.equal(
    feedbackSource("https://app.example/orders?token=private#credentials"),
    "https://app.example/orders",
  );
  for (const address of [
    "https://user:pass@dev.example/",
    "javascript:alert(1)",
    "https://app.example/reset-token/abcd",
  ]) {
    assert.equal(feedbackSource(address), undefined);
  }
  const link = feedbackLink(
    "https://design.example/team/catalog/latest/?auth=private#cookie=private&variant=other",
    thread,
  );
  assert.doesNotMatch(link, /private|other/u);
});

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

test("nested scrolling and sticky elements cannot produce document coordinates", () => {
  const body = {};
  const ancestor = { parentElement: body };
  const target = { parentElement: ancestor } as unknown as HTMLElement;
  const normal = {
    position: "static",
    overflowX: "visible",
    overflowY: "visible",
  };
  let style = normal;
  const surface = {
    document: {
      body,
      defaultView: {
        getComputedStyle: (element: unknown) =>
          element === ancestor ? style : normal,
      },
    },
  } as unknown as FeedbackSurface;
  assert.equal(usesDocumentScroll(surface, target), true);
  style = { ...normal, overflowY: "auto" };
  assert.equal(usesDocumentScroll(surface, target), false);
  style = { ...normal, position: "sticky" };
  assert.equal(usesDocumentScroll(surface, target), false);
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
    document: {
      querySelector: () => null,
      defaultView: { scrollX: 0, scrollY: 200 },
    },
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
  } as unknown as FeedbackSurface;
  assert.deepEqual(feedbackPin(surface, thread.context).pin, {
    left: 128.75,
    top: 261,
  });
  assert.match(
    feedbackPin(surface, {
      ...thread.context,
      viewport: { width: 1280, height: 800 },
    }).reason!,
    /исходный размер/u,
  );
  assert.match(
    feedbackPin(surface, { ...thread.context, scroll: undefined }).reason!,
    /координат/u,
  );
});

test("legacy product thread opens the captured screen with its fixture", () => {
  const url = new URL(
    feedbackLink("https://design.example/rev/older/#compare=1", {
      ...thread,
      context: {
        ...thread.context,
        mode: "product",
        side: "vue",
        frame: "components/text-field/with-error",
        screen: "screens/character-profile/invalid",
      },
    }),
  );
  assert.deepEqual(Object.fromEntries(new URLSearchParams(url.hash.slice(1))), {
    frame: "screens/character-profile/invalid",
    thread: "thread",
    device: "mobile",
    side: "vue",
    fixture: "taken-name",
  });
});

test("semantic product pin uses a visible marker at another viewport size", (t) => {
  Object.defineProperty(globalThis, "CSS", {
    configurable: true,
    value: { escape: (value: string) => value },
  });
  t.after(() => Reflect.deleteProperty(globalThis, "CSS"));
  let visible = true;
  let offset = 0;
  const element = {
    contains: (target: unknown) => target === element,
    checkVisibility: () => visible,
    getBoundingClientRect: () => ({
      width: 120,
      height: 20,
      left: 20,
      top: 60 + offset,
      right: 140,
      bottom: 80 + offset,
    }),
  };
  const surface = {
    document: {
      querySelector: (selector: string) =>
        selector === '[data-design-element="save"]'
          ? element
          : {
              dataset: {
                designScreen: "screens/profile/edit",
                designFixture: "taken-name",
              },
            },
      elementFromPoint: () => element,
    },
    frame: {
      clientWidth: 1280,
      clientHeight: 800,
      getBoundingClientRect: () => ({
        left: 30,
        top: 40,
        width: 640,
        height: 400,
      }),
    },
  } as unknown as FeedbackSurface;
  const context = {
    ...thread.context,
    mode: "product",
    element: "save",
    screen: "screens/profile/edit",
  };
  assert.deepEqual(feedbackPin(surface, context).pin, { left: 70, top: 75 });
  assert.match(
    feedbackPin(surface, { ...context, fixture: "other" }).reason!,
    /изменились/u,
  );
  assert.match(
    feedbackPin(surface, { ...context, screen: "screens/profile/view" })
      .reason!,
    /состояние/u,
  );
  offset = 800;
  assert.match(feedbackPin(surface, context).reason!, /видимой области/u);
  visible = false;
  assert.match(feedbackPin(surface, context).reason!, /скрыт/u);
});
