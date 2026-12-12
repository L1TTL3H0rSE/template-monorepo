import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { designAppFixture } from "./fixtures/design-app.mts";
import { exportDesign } from "../packages/design-catalog/src/cli/export.mts";
import { prepareDesign } from "../packages/design-catalog/src/cli/prepare.mts";
import { authoredStylesheets } from "../packages/design-catalog/src/resources.mts";
import { cssTokenViolations } from "../packages/design-catalog/src/styleTokens.mts";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "design-export-"));
  const { project: source } = designAppFixture(root);
  function write(file: string, value: string) {
    const path = join(source, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, value);
  }
  write("design-system/tokens.css", ":root {}");
  const resources = {
    "nested.html":
      '<link rel="stylesheet" href="style.CSS"><i style="padding-left: {{ tl.left }}; background: url(inline.svg)"></i><img srcset="  image.svg 1x, photo.svg 2x">',
    "view.html": '<iframe src="nested.html"></iframe>',
    "style.CSS": '@IMPORT "theme.css";',
    "theme.css":
      "@font-face{font-family:Fixture;src:url(font.woff2)}main{background:url(background.svg)}",
    "image.svg": "<svg/>",
    "photo.svg": "<svg/>",
    "background.svg": "<svg/>",
    "inline.svg": "<svg/>",
    "font.woff2": "font A",
  };
  for (const [file, value] of Object.entries(resources)) {
    write(`prototypes/profile/${file}`, value);
  }
  function manifest(omit = "", version?: string) {
    write(
      "publish.json",
      JSON.stringify({
        catalog: [],
        artifacts: {
          profile: {
            entry: "view.html",
            version,
            files: Object.keys(resources).filter(
              (file) => file !== "view.html" && file !== omit,
            ),
          },
        },
      }),
    );
  }
  manifest();
  return { root, source, manifest, write };
}

test("HTML и приложение читают одну фикстуру, чужие записи не публикуются", async (t) => {
  const { root, source, write } = fixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const app = dirname(source);
  const path = "design-system/fixtures/orders.js";
  const data = join(app, "fixtures/orders.json");
  mkdirSync(dirname(data));
  mkdirSync(join(root, "opendesign/design-system"), { recursive: true });
  writeFileSync(join(app, "fixtures/private.json"), '{"name":"Секрет"}');
  write(
    "prototypes/profile/view.html",
    '<script src="../../' + path + '"></script>',
  );
  const manifest = (fixtures: string[]) =>
    write(
      "publish.json",
      JSON.stringify({
        catalog: [],
        artifacts: { profile: { entry: "view.html", files: [], fixtures } },
      }),
    );
  manifest(["orders"]);
  for (const name of ["Иван", "Олег"]) {
    writeFileSync(data, JSON.stringify([{ name }]));
    if (name === "Олег") {
      assert.throws(() => exportDesign(root, "profile"), /устарела/u);
    }
    await prepareDesign(root, "web", false, true);
    const output = exportDesign(root, "profile");
    const script = readFileSync(join(output, path), "utf8");
    assert.ok(script.includes(JSON.parse(readFileSync(data, "utf8"))[0].name));
    assert.equal(
      existsSync(join(output, "design-system/fixtures/private.js")),
      false,
    );
  }
  manifest(["../private"]);
  await assert.rejects(
    prepareDesign(root, "web", false, true),
    /имя публичной фикстуры/u,
  );
});

test("проверка стилей обходит утверждённые страницы, iframe и импорты CSS", (t) => {
  const { root, source, write } = fixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  write(
    "prototypes/profile/view.html",
    `
    <iframe src="nested.html"></iframe>
    <link rel="stylesheet" href="archived.css">
    <link rel="preload" href="draft.css" as="style">
    <a href="draft.html">Черновик</a>
    <template><style>.bad { color: #fed; border-radius: 8px; }</style></template>
    <i style="border-color: currentColor"></i>
  `,
  );
  const violations: string[] = [];
  const styles = authoredStylesheets(
    realpathSync(source),
    ["prototypes/profile/view.html"],
    (file) => file.endsWith("/archived.css"),
    (file, css) => violations.push(...cssTokenViolations(file, css)),
  );
  assert.deepEqual(violations, [
    "prototypes/profile/view.html: color: #fed",
    "prototypes/profile/view.html: border-radius: 8px",
  ]);
  assert.deepEqual(
    [...styles],
    ["prototypes/profile/style.CSS", "prototypes/profile/theme.css"],
  );
});

test("оба режима экспорта требуют версию и выбранный вариант из DECISION.md", (t) => {
  const { root, manifest, write } = fixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  write("index.html", "Витрина");
  function decision(entry: string, version: string) {
    write(
      "prototypes/profile/DECISION.md",
      `## Задача\nПрофиль\n## Варианты\nview.html\n## Выбранный вариант\n${entry}\n## Причина выбора\nПроверен ввод\n## Версия\n${version}\n## Открытые вопросы\nНет.\n`,
    );
  }
  manifest("", "v1");
  for (const slug of [undefined, "profile"]) {
    assert.throws(
      () => exportDesign(root, slug),
      /Для публикации нужен .*profile[/\\]DECISION\.md.*причину выбора/u,
    );
  }
  decision("view.html", "v2");
  for (const slug of [undefined, "profile"]) {
    assert.throws(
      () => exportDesign(root, slug),
      /версия «profile» должна совпадать с DECISION.md \(v2\)/u,
    );
  }
  decision("other.html", "v1");
  for (const slug of [undefined, "profile"]) {
    assert.throws(
      () => exportDesign(root, slug),
      /выбранный вариант должен совпадать с view\.html/u,
    );
  }
  decision("view.html", "v1");
  assert.ok(existsSync(exportDesign(root)));
  assert.ok(existsSync(exportDesign(root, "profile")));
});

test("ошибка в пути пары не скрывает опубликованный макет как черновик", (t) => {
  const { root, write } = fixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  write("index.html", "Каталог");
  designAppFixture(root, "web", [
    {
      id: "screens",
      title: "Экраны",
      items: [
        {
          group: "screens/profile",
          id: "profile",
          title: "Профиль",
          description: "",
          width: 390,
          height: 844,
          controls: [],
          frames: {
            default: "opendesign-build/v1/screens/profile/default.html",
          },
          artifacts: { default: "prototypes/profile/lost.html" },
        },
      ],
    },
    { id: "tokens", title: "Токены", items: [] },
  ]);
  assert.throws(
    () => exportDesign(root),
    /screens\/profile\/default.+lost\.html/u,
  );
  write("prototypes/profile/lost.html", "Не выбран для публикации");
  assert.doesNotMatch(exportDesign(root, undefined, true), /lost\.html/u);
});

test("публикует только выбранные файлы и сохраняет прошлую сборку при ошибке", (t) => {
  const root = mkdtempSync(join(tmpdir(), "design-export-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { project: source } = designAppFixture(root);
  const profile = join(source, "prototypes", "profile");
  mkdirSync(profile, { recursive: true });
  mkdirSync(join(source, "design-system"));
  writeFileSync(join(source, "design-system/tokens.css"), ":root {}");
  writeFileSync(join(profile, "view.html"), "Профиль");
  writeFileSync(join(profile, "draft.html"), "Новый черновик");
  writeFileSync(join(profile, "demo.js"), "void 0");
  const manifest = (files: string[]) =>
    writeFileSync(
      join(source, "publish.json"),
      JSON.stringify({
        catalog: [],
        artifacts: { profile: { entry: "view.html", files } },
      }),
    );
  manifest(["demo.js"]);
  const output = exportDesign(root, "profile");
  assert.match(
    readFileSync(join(output, "index.html"), "utf8"),
    /prototypes\/profile\/view\.html/,
  );
  assert.ok(existsSync(join(output, "design-system/tokens.css")));
  assert.ok(existsSync(join(output, "prototypes/profile/demo.js")));
  assert.ok(!existsSync(join(output, "prototypes/profile/draft.html")));
  assert.ok(!existsSync(join(output, "opendesign-build")));
  manifest(["missing.css"]);
  assert.throws(() => exportDesign(root, "profile"), /missing.css/);
  assert.ok(existsSync(join(output, "prototypes/profile/demo.js")));
  manifest(["../../publish.json"]);
  assert.throws(() => exportDesign(root, "profile"), /обычный файл/);
  assert.throws(() => exportDesign(root, "../secret"), /отсутствует/);
  manifest([]);
  assert.equal(exportDesign(root, "profile"), output);
  assert.ok(!existsSync(join(output, "prototypes/profile/demo.js")));
  assert.equal(readFileSync(join(profile, "demo.js"), "utf8"), "void 0");
});

test("CLI экспортирует HTML с подключением, даже когда потребитель Vue сломан", (t) => {
  const { root } = fixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cli = fileURLToPath(
    new URL("../packages/design-catalog/src/cli/export.mts", import.meta.url),
  ).replaceAll("\\", "/");
  const compiler = createRequire(
    new URL("../packages/design-catalog/package.json", import.meta.url),
  ).resolve("vue/compiler-sfc");
  const { packageManager } = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  ) as { packageManager: string };
  writeFileSync(
    join(root, "catalog.cjs"),
    `const { parse } = require(${JSON.stringify(compiler)});
const { errors } = parse(require("node:fs").readFileSync("App.vue", "utf8"));
if (errors.length) throw new Error("Ошибка компиляции Vue: " + errors[0].message);
`,
  );
  writeFileSync(
    join(root, "App.vue"),
    "<template><div></template><script setup>const =</script>",
  );
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({
      packageManager,
      scripts: {
        "design:export": `node "${cli}"`,
        "build:opendesign": "node catalog.cjs",
      },
    }),
  );
  const npmExec = process.env.npm_execpath;
  const pnpm =
    npmExec && /[\\/]pnpm\.([cm]?js)$/u.test(npmExec) ? npmExec : undefined;
  assert.throws(
    () =>
      execFileSync(
        process.execPath,
        pnpm ? [pnpm, "run", "build:opendesign"] : ["catalog.cjs"],
        { cwd: root, stdio: "pipe" },
      ),
    /Ошибка компиляции Vue/u,
  );
  const invoked = pnpm
    ? [pnpm, "run", "design:export", "profile"]
    : [cli, "profile"];
  const result = execFileSync(process.execPath, invoked, {
    cwd: root,
    encoding: "utf8",
  });
  assert.match(result, /Каталог для публикации:/u);
  const output = join(root, "dist/design-artifacts/web/profile");
  assert.match(
    readFileSync(join(output, "index.html"), "utf8"),
    /prototypes\/profile\/view\.html/u,
  );
  assert.ok(existsSync(join(output, "prototypes/profile/background.svg")));
  assert.ok(!existsSync(join(output, "opendesign-build")));
});

for (const [file, owner] of [
  ["image.svg", "nested.html"],
  ["inline.svg", "nested.html"],
  ["photo.svg", "nested.html"],
  ["theme.css", "style.CSS"],
  ["background.svg", "theme.css"],
  ["font.woff2", "theme.css"],
]) {
  test(`экспорт выявляет незаявленный ${file} из ${owner}`, (t) => {
    const { root, manifest } = fixture();
    t.after(() => rmSync(root, { recursive: true, force: true }));
    manifest(file);
    assert.throws(
      () => exportDesign(root, "profile"),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.ok(error.message.includes(`prototypes/profile/${owner}:`));
        assert.ok(error.message.includes(`«${file}»`));
        return true;
      },
    );
  });
}

test("одинаковый экспорт сохраняет SHA; новая ревизия не меняет HTML, CSS, фон, шрифт и картинку прежней", (t) => {
  const { root, write } = fixture();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  write(
    "index.html",
    '<script src="opendesign-build/catalog-data.js"></script>',
  );
  write("opendesign-build/catalog-data.js", "");
  const first = exportDesign(root);
  assert.equal(exportDesign(root), first);
  const tracked = [
    "view.html",
    "nested.html",
    "theme.css",
    "background.svg",
    "font.woff2",
    "image.svg",
  ];
  const original = tracked.map((file) =>
    readFileSync(join(first, "prototypes/profile", file)),
  );
  write("prototypes/profile/background.svg", '<svg viewBox="0 0 4 4"/>');
  write("prototypes/profile/font.woff2", "font B");
  write("prototypes/profile/image.svg", '<svg viewBox="0 0 8 8"/>');
  const second = exportDesign(root);
  assert.notEqual(second, first);
  assert.equal(exportDesign(root), second);
  assert.deepEqual(
    tracked.map((file) =>
      readFileSync(join(first, "prototypes/profile", file)),
    ),
    original,
  );
  const index = JSON.parse(
    readFileSync(join(root, "dist/design/web/revisions.json"), "utf8"),
  );
  const firstId = first.split(/[\\/]/u).at(-1);
  const secondId = second.split(/[\\/]/u).at(-1);
  assert.deepEqual(index, {
    latest: secondId,
    revisions: [firstId, secondId].sort(),
  });
  assert.ok(
    readFileSync(
      join(root, "dist/design/web/latest/index.html"),
      "utf8",
    ).includes('fetch("../revisions.json"'),
  );
});
