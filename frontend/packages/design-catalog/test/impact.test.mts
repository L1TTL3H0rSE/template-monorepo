import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

import { catalogStates } from "../src/catalog/states.ts";
import { changedFrames } from "../src/cli/impact.mts";
import { assembleCatalog } from "../src/model.ts";
import { projectSections } from "../src/sections.ts";

test("граф объясняет зависимость двух приложений от Vue, локального шрифта и общих токенов", (t) => {
  const root = mkdtempSync(join(tmpdir(), "opendesign-impact-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  function write(path: string, value: string) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, value);
  }
  const library = "packages/controls/src";
  write(
    "design.workspace.json",
    '{"version":1,"components":"packages/controls"}',
  );
  write("packages/controls/package.json", '{"name":"@fixture/ui"}');
  write(library + "/components/Button.vue", "<template><button /></template>");
  write(library + "/assets/scss/global.scss", '@use "./_breakpoints.scss";');
  write(library + "/assets/scss/_breakpoints.scss", "$tablet: 768px;");
  const tokens = library + "/design-tokens.json";
  write(tokens, "{}");

  function fixture(app: string) {
    const project = "applications/" + app;
    const screen = project + "/screens/Screen.vue";
    const wrapper = project + "/app/components/Wrapper.vue";
    write(
      screen,
      '<script setup>import Wrapper from "~/components/Wrapper.vue";</script><template><Wrapper /></template>',
    );
    write(
      wrapper,
      '<script setup>import { Button as Action } from "@fixture/ui";</script><template><Action /></template>',
    );
    const descriptor = {
      group: "screens/demo",
      section: "screens",
      order: 0,
      title: app,
      description: "",
      source: "../../screens/Screen.vue",
      states: { normal: { title: "Обычное" } },
      artifacts: { normal: "prototypes/demo/index.html" },
    };
    write(
      project + "/design/frames/Screen.frames.ts",
      "export default " + JSON.stringify(descriptor),
    );
    const prototype = project + "/opendesign/prototypes/demo/";
    write(
      prototype + "index.html",
      '<link rel="stylesheet" href="theme.css"><p>Тест</p>',
    );
    write(prototype + "theme.css", '@import "./fonts.css";');
    write(
      prototype + "fonts.css",
      '@font-face{font-family:Fixture;src:url("./fixture.woff2?v=1")}',
    );
    write(prototype + "fixture.woff2", "fixture");
    const states = catalogStates(
      assembleCatalog([descriptor], projectSections({ id: app, title: app }))
        .sections,
    );
    return { states, screen, wrapper, prototype };
  }
  const first = fixture("first");
  const second = fixture("second");
  const editor = "packages/design-catalog/src/catalog/Catalog.vue";
  write(
    editor,
    '<script setup>const load = () => import("./Editor.vue");</script>',
  );
  const find = (app: "first" | "second", paths: string[]) =>
    changedFrames(
      root,
      app,
      app === "first" ? first.states : second.states,
      paths,
    );

  const component = library + "/components/Button.vue";
  assert.deepEqual(find("first", [editor])[0]?.expanded?.unmapped, [editor]);
  assert.deepEqual(find("first", [component])[0]?.paths, [
    [component, first.wrapper, first.screen],
  ]);
  assert.deepEqual(find("second", [component])[0]?.paths, [
    [component, second.wrapper, second.screen],
  ]);

  const system = "opendesign/design-system/";
  const reference =
    "packages/controls/scripts/design-system/primitives/button.scss";
  write(system + "tokens.css", ".button {}");
  write(
    system + "frames/button.html",
    '<link rel="stylesheet" href="../tokens.css">',
  );
  const page = "applications/first/" + system + "tokens.css";
  write(page, ".button {}");
  write(
    first.prototype + "theme.css",
    `@import "../../design-system/tokens.css"; @import "./fonts.css";`,
  );
  // Без собственных стилей HTML повторяет Vue, поэтому проверять надо обе стороны.
  assert.deepEqual(find("first", [component])[0]?.linked, [component]);
  write(reference, ".button {}");
  assert.deepEqual(find("first", [component])[0]?.linked, []);
  const [referenceResult] = find("first", [reference]);
  assert.deepEqual(referenceResult?.linked, [reference]);
  assert.deepEqual(referenceResult?.paths, []);
  assert.equal(referenceResult?.expanded, undefined);

  const font = first.prototype + "fixture.woff2";
  const [fontResult] = find("first", [font]);
  assert.deepEqual(fontResult?.linked, [font]);
  assert.deepEqual(fontResult?.causes, [
    {
      kind: "font",
      side: "html",
      path: [
        font,
        first.prototype + "fonts.css",
        first.prototype + "theme.css",
        first.prototype + "index.html",
      ],
    },
  ]);
  assert.deepEqual(find("second", [font]), []);

  for (const app of ["first", "second"] as const) {
    const [result] = find(app, ["frontend/" + tokens, component]);
    assert.ok(result);
    assert.ok(
      result?.causes.some(
        ({ kind, side, path }) =>
          kind === "tokens" && side === "vue" && path[0] === tokens,
      ),
    );
    assert.ok(
      result.causes.some(
        ({ kind, path }) => kind === "vue" && path[0] === component,
      ),
    );
    assert.equal(result.expanded, undefined);
  }
});
