import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

import { discoverFrameEntries } from "../src/discover.mts";

test("обнаруживает новый SFC без дескриптора и показывает незавершённое Vue-состояние", (t) => {
  const { root, write } = fixture(t);
  const frames = join(root, "design/frames");
  const directory = join(root, "app/components");
  const sources = [{ directory, section: "components" as const }];
  write("app/components/NoticePanel.vue", "<template><aside /></template>");
  write(
    "design/frames/NoticePanel.frames.ts",
    `
    export default {
      group: "components/notice-panel",
      section: "components",
      source: "../../app/components/NoticePanel.vue",
      states: { simple: { title: "Базовое" }, complex: "Сложное" },
    };
  `,
  );
  write("app/components/LoadingHint.vue", "<template><span /></template>");
  write(
    "app/components/LoadingHint.frame.vue",
    "<template><span /></template>",
  );
  const [registered, automatic] = discoverFrameEntries(
    [frames],
    sources,
    false,
  );
  assert.deepEqual(Object.keys(registered!.stateRenderers), ["simple"]);
  assert.equal(automatic!.descriptor.group, "components/loading-hint");
  assert.equal(automatic!.descriptor.automatic, true);
  assert.deepEqual(Object.keys(automatic!.stateRenderers), ["default"]);
  assert.throws(
    () => discoverFrameEntries([frames], sources),
    /NoticePanel\.frame\.vue.*components\/notice-panel\/complex/u,
  );
});

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "opendesign migration "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function write(path: string, value: string) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, value);
  }
  function run(task: string, ...args: string[]) {
    const script = fileURLToPath(
      new URL("../src/cli/" + task + ".mts", import.meta.url),
    );
    return spawnSync(process.execPath, [script, ...args], {
      cwd: root,
      encoding: "utf8",
      env: {
        ...process.env,
        DESIGN_APP: task === "implement" ? "web" : "",
        npm_execpath: join(root, "fake-pnpm.mjs"),
      },
    });
  }
  return { root, write, run };
}

test("app:new выводит scope и сохраняет существующее приложение", (t) => {
  for (const [ui, name] of [
    ["@starter/components", "@starter/billing"],
    ["@digiversity/ui", "@digiversity/billing"],
  ] as const) {
    const { root, write, run } = fixture(t);
    write("fake-pnpm.mjs", "");
    write("packages/components/package.json", JSON.stringify({ name: ui }));
    write(
      "packages/design-catalog/package.json",
      '{"name":"@starter/design-catalog"}',
    );
    write(
      "packages/eslint-config/package.json",
      '{"name":"@starter/eslint-config"}',
    );
    write("opendesign/index.html", "<html></html>");
    write("opendesign/publish.json", '{"catalog":[]}');
    write("packages/components/scripts/prepare-design-system.mts", "");
    write("packages/conflict/package.json", JSON.stringify({ name }));
    assert.match(run("app-new", "billing").stderr, /Имя пакета уже занято/u);
    assert.ok(!existsSync(join(root, "applications/billing")));
    write("packages/conflict/package.json", '{"name":"@starter/another"}');
    const created = run("app-new", "billing");
    assert.equal(created.status, 0, created.stderr);
    const manifest = join(root, "applications/billing/package.json");
    const original = readFileSync(manifest, "utf8");
    assert.equal(JSON.parse(original).name, name);
    assert.equal(JSON.parse(original).dependencies[ui], "workspace:*");
    assert.notEqual(run("app-new", "billing").status, 0);
    assert.equal(readFileSync(manifest, "utf8"), original);
  }
});

test("implement учитывает выбор раздела и проверяет все HTML-состояния до записи", (t) => {
  const { root, write, run } = fixture(t);
  const app = "applications/web/";
  const prototype = app + "opendesign/prototypes/orders/";
  const frames = join(root, app, "design/frames");
  write(
    "packages/components/src/design-tokens.json",
    JSON.stringify({
      breakpoints: {
        tablet: { $value: { value: 768, unit: "px" } },
        tablet_large: { $value: { value: 1024, unit: "px" } },
      },
    }),
  );
  write(app + "package.json", '{"name":"@starter/web"}');
  write(
    app + "design.config.ts",
    `
    export default { id: "web", title: "Test", shell: { navigation: {
      brand: { to: "/", label: "Главная" }, footer: "Подвал",
      links: [{ to: "/north", label: "Север" }, { to: "/south", label: "Юг" }] } } };
  `,
  );
  const states = { default: "index.html", closed: "closed.html" };
  const publish = (activeRoute?: string) =>
    write(
      app + "opendesign/publish.json",
      JSON.stringify({
        artifacts: {
          orders: {
            version: "v1",
            entry: "index.html",
            files: ["closed.html"],
            states,
            activeRoute,
          },
        },
      }),
    );
  const decide = (activeRoute?: string) =>
    write(
      prototype + "DECISION.md",
      `
## Задача
Заказы
## Варианты
index.html
## Выбранный вариант
index.html
## Причина выбора
Утверждено
## Версия
v1
## Открытые вопросы
Нет
${activeRoute ? "## Раздел навигации\n" + activeRoute : ""}
`,
    );
  const page =
    "<!doctype html><html><head></head><body><!-- page-content --><main>Заказы</main></body></html>";
  write(prototype + "index.html", page);
  write(prototype + "closed.html", "<html><body></body></html>");

  publish();
  decide();
  const choices = run("implement", "orders");
  assert.notEqual(choices.status, 0);
  assert.match(
    choices.stderr,
    /design:implement orders --active-route \/north/u,
  );
  assert.match(choices.stderr, /Без общей оболочки/u);
  assert.ok(!existsSync(frames));

  publish("/south");
  decide("/north");
  assert.match(
    run("implement", "orders").stderr,
    /DECISION.md и publish.json расходятся/u,
  );
  assert.match(
    run("implement", "orders", "--component").stderr,
    /несовместим с --component/u,
  );
  assert.match(
    run("implement", "orders", "--active-route", "/south").stderr,
    /page-content.*closed.html/u,
  );
  assert.ok(!existsSync(frames));

  write(prototype + "closed.html", page);
  const args = ["orders", "--active-route", "/south"];
  const dry = run("implement", ...args, "--dry-run");
  assert.equal(dry.status, 0, dry.stderr);
  const { expected, diff } = JSON.parse(dry.stdout);
  assert.match(diff, /OrdersScreen\.frames\.ts/u);
  assert.match(diff, /OrdersScreen\.vue/u);
  assert.ok(!existsSync(frames));
  write(prototype + "closed.html", page.replace("Заказы", "Новые заказы"));
  const stale = run("implement", ...args, "--expected", expected);
  assert.notEqual(stale.status, 0);
  assert.match(stale.stderr, /Подготовьте новый diff/u);
  assert.ok(!existsSync(frames));
  write(prototype + "closed.html", page);
  const chosen = run("implement", ...args, "--expected", expected);
  assert.equal(chosen.status, 0, chosen.stderr);
  assert.match(chosen.stdout, /Раздел навигации — \/south/u);
  assert.match(
    readFileSync(join(frames, "OrdersScreen.frames.ts"), "utf8"),
    /activeRoute: "\/south"/u,
  );
});

test("импортирует Button, Tabs и подтверждённую обвязку без запуска Storybook", (t) => {
  const { root, write, run } = fixture(t);
  write("applications/web/package.json", '{"name":"@starter/web"}');
  write(
    "applications/web/design.config.ts",
    'throw new Error("design config executed");',
  );
  write(
    "examples/.storybook/main.ts",
    `
    throw new Error("foreign config executed");
    const config = { stories: ["./pilot/*.stories.ts", "../*.stories.ts", "./docs/*.mdx", "../../missing/*.stories.ts"] };
    export default config;
  `,
  );
  write("examples/Button.vue", "<template><button /></template>");
  write(
    "examples/.storybook/pilot/Tabs.vue",
    `
    <script setup lang="ts">const active = defineModel<string>(); const items = defineModel<string[]>("items");</script>
    <template><button @click="active = 'other'; items = ['other']">{{ active }}</button></template>
  `,
  );
  write(
    "examples/.storybook/pilot/TabsDemo.vue",
    "<template><div><slot>Tabs</slot></div></template>",
  );
  write(
    "examples/Button.stories.ts",
    `
    import Button from "./Button.vue";
    throw new Error("foreign story executed");
    const args = { disabled: false };
    export default { component: Button, title: "Components/Button", args, argTypes: {
      variant: { options: ["main"], mapping: { main: "primary" } },
    }};
    export const First = { args: { label: "Save", variant: "main" } };
    export const Decorated = { decorators: [unknownDecorator], play: async ({ canvas }) => { await canvas.click(); } };
  `,
  );
  write(
    "examples/.storybook/pilot/Tabs.stories.ts",
    `
    import Tabs from "./Tabs.vue";
    import TabsDemo from "./TabsDemo.vue";
    export default { component: Tabs, title: "Components/Tabs" };
    export const Basic = { args: { modelValue: "initial", items: ["initial"] } };
    export const Wrapper = { render: () => ({ components: { TabsDemo }, template: "<TabsDemo />" }) };
  `,
  );
  write(
    "examples/.storybook/docs/Button.mdx",
    `
    import * as Stories from "../../Button.stories";
    <Meta of={Stories} />
    <Canvas of={Stories.First} />
    [Figma](https://example.test/figma)
  `,
  );
  const command = (...args: string[]) =>
    run(
      "import",
      "storybook",
      "--app",
      "web",
      "--source-root",
      join(root, "examples"),
      ...args,
    );
  const dryRun = command("--dry-run");
  assert.equal(dryRun.status, 0, dryRun.stderr);
  assert.match(dryRun.stdout, /components-button--first/u);
  assert.match(dryRun.stdout, /unknownDecorator/u);
  assert.match(dryRun.stdout, /кандидат на шаги/u);
  assert.match(dryRun.stdout, /Stories\.First/u);
  assert.match(dryRun.stdout, /example\.test\/figma/u);
  assert.match(dryRun.stdout, /выходит за корень/u);
  assert.ok(!existsSync(join(root, "applications/web/design")));

  const button = ["--group", "components-button"];
  const tabs = [
    "--group",
    "components-tabs",
    "--wrapper",
    "Wrapper=" + join(root, "examples/.storybook/pilot/TabsDemo.vue"),
  ];
  for (const group of [button, tabs]) {
    const preview = command(...group, "--dry-run");
    assert.equal(preview.status, 0, preview.stderr);
    const plan = JSON.parse(preview.stdout);
    assert.ok(
      plan.changes.every((change: { diff: string }) =>
        change.diff.startsWith("--- /dev/null\n+++ b/"),
      ),
    );
    const imported = command(...group);
    assert.equal(imported.status, 0, imported.stderr);
    assert.match(imported.stdout, /"result": "create"/u);
    const repeat = command(...group);
    assert.equal(repeat.status, 0, repeat.stderr);
    assert.doesNotMatch(
      repeat.stdout,
      /"result": "create"|"result": "conflict"/u,
    );
    assert.ok(
      JSON.parse(repeat.stdout).changes.every(
        (change: { diff?: string }) => !change.diff,
      ),
    );
  }
  const frames = join(root, "applications/web/design/frames");
  const entries = discoverFrameEntries([frames]);
  const buttonEntry = entries.find(({ descriptor }) =>
    descriptor.group.endsWith("button"),
  )!;
  assert.deepEqual(buttonEntry.descriptor.states, {
    first: {
      title: "First",
      props: { disabled: false, label: "Save", variant: "primary" },
    },
  });
  const tabsEntry = entries.find(({ descriptor }) =>
    descriptor.group.endsWith("tabs"),
  )!;
  assert.deepEqual(Object.keys(tabsEntry.stateRenderers), ["basic", "wrapper"]);
  assert.match(
    tabsEntry.stateRenderers.wrapper!,
    /storybook-components-tabs\.examples\/wrapper\.vue$/u,
  );
  const editedFrame = join(frames, "storybook-components-button.frames.ts");
  const previous = readFileSync(editedFrame, "utf8");
  const original = "// авторская правка\n" + previous;
  write(relative(root, editedFrame), original);
  const conflict = command(...button);
  assert.notEqual(conflict.status, 0);
  assert.match(conflict.stdout, /"current": "\/\/ авторская правка/u);
  assert.match(conflict.stdout, /"incoming": "export default/u);
  assert.match(
    JSON.parse(conflict.stdout).changes[0].diff,
    /-\/\/ авторская правка/u,
  );
  assert.equal(readFileSync(editedFrame, "utf8"), original);

  write(
    "examples/.storybook/main.ts",
    "export default { stories: process.argv.slice(2) };",
  );
  const dynamic = command("--dry-run");
  assert.equal(dynamic.status, 0, dynamic.stderr);
  assert.match(dynamic.stdout, /вычисляются динамически/u);
  const explicit = command(
    "--dry-run",
    "--file",
    "Button.stories.ts",
    "--file",
    "../**/*.stories.ts",
  );
  assert.equal(explicit.status, 0, explicit.stderr);
  assert.match(explicit.stdout, /components-button--first/u);
  assert.match(explicit.stdout, /выходит за корень/u);
});

test("Designer сохраняет начальные аргументы, элементы управления и ID ссылки", (t) => {
  const { root, write, run } = fixture(t);
  write("applications/web/package.json", '{"name":"@starter/web"}');
  write(
    "examples/.storybook/main.ts",
    'export default { stories: ["../src/*.stories.ts"] };',
  );
  write(
    "examples/.storybook/pilot/args.ts",
    'throw new Error("Storybook executed"); export const pilotArgs = {};',
  );
  write("examples/src/ButtonDemo.vue", "<template><button /></template>");
  write(
    "examples/src/Button.stories.ts",
    `
    import { pilotArgs } from "../.storybook/pilot/args";
    import ButtonDemo from "./ButtonDemo.vue";
    export default { title: "Components/Button" };
    export const Designer = {
      args: { label: "Save", icons: "none", loading: false, description: "</script><p>Без разметки</p>" },
      argTypes: { icons: { name: "Иконка", options: ["none", "before", "after"] } },
      decorators: [pilotArgs],
      render: () => ({ components: { ButtonDemo }, template: "<ButtonDemo />" }),
    };
  `,
  );
  const result = run(
    "import",
    "storybook",
    "--app",
    "web",
    "--source-root",
    join(root, "examples"),
    "--group",
    "components-button",
    "--wrapper",
    "Designer=" + join(root, "examples/src/ButtonDemo.vue"),
  );
  assert.equal(result.status, 0, result.stderr);
  const parent = join(root, "applications/web/design");
  const example = readFileSync(
    join(parent, "frames/storybook-components-button.examples/designer.vue"),
    "utf8",
  );
  assert.match(example, /const story = "components-button--designer"/u);
  assert.match(example, /label: "Save"/u);
  assert.doesNotMatch(example, /<\/script><p>Без разметки/u);
  assert.match(example, /options: \["none", "before", "after"\]/u);
  assert.match(example, /storybook-example/u);
  assert.match(example, /@reset="reset"/u);
  const links = JSON.parse(
    readFileSync(
      join(parent, "imports/storybook-components-button.json"),
      "utf8",
    ),
  );
  assert.equal(
    links.states["components-button--designer"].frame,
    "components/storybook-components-button/designer",
  );
});
