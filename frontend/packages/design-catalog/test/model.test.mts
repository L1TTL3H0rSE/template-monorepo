import assert from "node:assert/strict";
import test from "node:test";

import {
  assembleCatalog,
  registeredRoutes,
  withPublication,
  type FrameGroup,
} from "../src/model.ts";
import { playgroundValues } from "../src/playground.ts";
const descriptor: FrameGroup = {
  group: "screens/orders",
  section: "screens",
  title: "Заказы",
  description: "",
  order: 0,
  states: { empty: "Пусто" },
  routes: { "/orders": { state: "empty" } },
  artifacts: { empty: "prototypes/orders/empty.html" },
};
const sections = [{ id: "screens", title: "Экраны", items: [] }];
test("описание связывает состояние, маршрут и выбранный HTML", () => {
  const catalog = assembleCatalog([descriptor], sections);
  assert.equal(
    registeredRoutes([descriptor]).get("/orders")?.frame,
    "screens/orders/empty",
  );
  const site = withPublication(catalog, {
    catalog: [],
    artifacts: { orders: { entry: "empty.html", files: [], version: "v2" } },
  });
  assert.equal(
    site.sections[0]?.items[0]?.referenceVersions?.[
      "prototypes/orders/empty.html"
    ],
    "v2",
  );
  assert.throws(
    () => assembleCatalog([descriptor, descriptor], sections),
    /Повторная группа/,
  );
  assert.throws(
    () =>
      registeredRoutes([
        { ...descriptor, routes: { "/orders": { state: "unknown" } } },
      ]),
    /маршрут/u,
  );
  assert.throws(
    () =>
      assembleCatalog(
        [{ ...descriptor, controls: [{ label: "Состояние", options: [] }] }],
        sections,
      ),
    /Переключатели/,
  );
  assert.throws(
    () =>
      assembleCatalog(
        [{ ...descriptor, artifacts: { busy: "prototypes/orders/busy.html" } }],
        sections,
      ),
    /Некорректная пара/,
  );
});
test("параметры примера сохраняют скаляры и текст, доступные контролам", () => {
  const values = playgroundValues(
    JSON.stringify({
      size: "small",
      disabled: false,
      modelValue: 3,
      label: "Текст",
      onClick: "click",
      href: "javascript:void(0)",
      options: { nested: true },
    }),
  );
  assert.deepEqual(
    { ...values },
    { size: "small", disabled: false, modelValue: 3, label: "Текст" },
  );
  assert.throws(() => playgroundValues("[]"), /объект/u);
});
