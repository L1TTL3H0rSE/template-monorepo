import assert from "node:assert/strict";
import test from "node:test";

import { compile, createSSRApp, defineComponent, h } from "vue";
import { renderToString } from "vue/server-renderer";

import {
  artifactPreviewFile,
  artifactPreviewHref,
  assembleCatalog,
  frameGroupsWithExamples,
  matchesArtifactFixture,
  registeredRoutes,
  withPublication,
  type FrameGroup,
} from "../src/model.ts";
import { playgroundSnippet, playgroundValues } from "../src/playground.ts";

test("Vue-пример выводит содержимое слота как текст", async () => {
  const source = playgroundSnippet(
    "Example",
    {},
    {
      default: `Итого: {{ total }} "да" 'нет' & <b>текст</b>`,
    },
  );
  const Example = defineComponent({
    setup(_, { slots }) {
      return () => h("p", slots.default?.());
    },
  });
  const app = createSSRApp({
    render: compile(source),
    components: { Example },
  });

  assert.equal(
    await renderToString(app),
    "<p>Итого: {{ total }} &quot;да&quot; &#39;нет&#39; &amp; &lt;b&gt;текст&lt;/b&gt;</p>",
  );
});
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
test("Vue-пример привязан к ключу состояния экрана", () => {
  const descriptors = { "Orders.frames.ts": descriptor };
  const source = "<template>Нет заказов</template>";
  const groups = frameGroupsWithExamples(descriptors, {
    "Orders.examples/empty.vue": source,
  });
  const item = assembleCatalog(groups, sections).sections[0]?.items[0];
  assert.deepEqual(item?.vueExamples, { "": source });
  assert.throws(
    () =>
      frameGroupsWithExamples(descriptors, {
        "Orders.examples/missing.vue": source,
      }),
    /без зарегистрированного состояния/,
  );
});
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
test("у сценариев общий исходник, а у каждого превью свои состояние и данные", () => {
  const file = "prototypes/orders/v2/Мои заказы.html";
  const group: FrameGroup = {
    ...descriptor,
    artifacts: {},
    states: { empty: "Пусто", busy: "Загрузка" },
    artifactScenarios: { file, states: ["empty", "busy"] },
    activeRoute: "/orders",
    artifactFixtures: ["sample-1"],
    artifactFixturePrefix: "orders:",
    legacyArtifacts: descriptor.artifacts,
  };
  const item = assembleCatalog([group], sections).sections[0]!.items[0]!;
  const preview = "opendesign-build/pages/" + file;
  assert.equal(artifactPreviewFile(item, "empty"), preview);
  assert.equal(item.artifacts?.busy, file);
  assert.equal(item.legacyArtifacts?.empty, "prototypes/orders/empty.html");
  assert.equal(artifactPreviewHref(item, "empty"), preview + "?state=empty");
  assert.equal(
    artifactPreviewHref(item, "busy", "sample-1"),
    preview + "?state=busy&fixture=sample-1",
  );
  assert.equal(matchesArtifactFixture(item, "another"), false);
  assert.equal(
    artifactPreviewHref(item, "busy", "orders:page=2&row=3"),
    preview + "?state=busy&fixture=orders%3Apage%3D2%26row%3D3",
  );
  for (const [states, expected] of [
    [["empty", "unknown"], /Неизвестный или повторный.*unknown/u],
    [["empty", "busy", "empty"], /Неизвестный или повторный.*empty/u],
  ] as const) {
    assert.throws(
      () =>
        assembleCatalog(
          [{ ...group, artifactScenarios: { file, states: [...states] } }],
          sections,
        ),
      expected,
    );
  }
  const draft = assembleCatalog(
    [{ ...group, artifactScenarios: { file, states: ["empty"] } }],
    sections,
  ).sections[0]!.items[0]!;
  assert.ok(draft.frames.busy);
  assert.equal(draft.artifacts?.busy, undefined);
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
