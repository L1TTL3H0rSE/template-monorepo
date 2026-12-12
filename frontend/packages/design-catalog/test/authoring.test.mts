import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

import { designAppFixture } from "../../../scripts/fixtures/design-app.mts";
import { compose, namedParts } from "../src/authoring/composition.mts";
import { prepareConcept } from "../src/authoring/concepts.mts";
import { concepts } from "../src/authoring/layouts.ts";
import { compositionLibrary } from "../src/authoring/library.mts";
import { publishDesign } from "../src/cli/publish.mts";
import { workspace } from "../src/cli/workspace.mts";
import { readDecision } from "../src/decision.mts";

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "od-concept-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { project } = designAppFixture(root);
  const selected = workspace(root, "web");
  mkdirSync(join(project, "design-system"));
  writeFileSync(
    join(project, "design-system/tokens.css"),
    "html { color: black }",
  );
  const manifest = join(project, "publish.json");
  writeFileSync(manifest, JSON.stringify({ frames: [], artifacts: {} }));
  const file = (path: string) => join(project, "prototypes", path);
  const text = (path: string) => readFileSync(file(path), "utf8");
  const input = {
    kind: "concept",
    operation: "prepare",
    slug: "directory",
    title: "Список & поиск",
    layouts: concepts,
    brief: "Какая форма лучше?\n## Версия\nЭто обычный текст.",
  };
  const draft = prepareConcept(selected, input);
  return { root, project, selected, file, text, manifest, draft, input };
}

test("три варианта и четвёртая композиция сохраняют независимость и локальные связи", (t) => {
  const { selected, text, file, draft, manifest, input } = fixture(t);
  assert.match(draft.diff(), /directory\/drawer.html/u);
  assert.throws(() => draft.save("0".repeat(64)), /Подготовьте новый diff/u);
  const { entries } = draft.save(draft.result.expected);
  assert.equal(entries.length, 3);
  assert.deepEqual(JSON.parse(readFileSync(manifest, "utf8")).artifacts, {});
  assert.match(text("directory/index.html"), /Список &amp; поиск/u);
  assert.match(text("directory/drawer.html"), / data-drawer/u);
  assert.doesNotMatch(text("directory/dialog.html"), / data-drawer/u);
  assert.match(text("directory/DECISION.md"), /> ## Версия/u);
  const original = text("directory/index.html");
  writeFileSync(
    file("directory/index.html"),
    original.replace("Изменить название", "Переименовать"),
  );
  assert.throws(() => prepareConcept(selected, input), /уже существует/u);
  const [form, drawer, ,] = entries;
  const fourth = prepareConcept(selected, {
    ...input,
    slug: "combined",
    from: drawer,
    layouts: undefined,
    parts: [
      { file: form, part: "editor", append: false },
      { file: form, part: "directory", append: true },
      { file: form, part: "directory", append: true },
    ],
  });
  assert.match(fourth.result.comparison!, /Переименовать/u);
  fourth.save(fourth.result.expected);
  const copied = text("combined/drawer.html");
  assert.match(copied, /Переименовать/u);
  assert.match(copied, /data-drawer/u);
  assert.match(copied, /aria-controls="copy-2-records"/u);
  assert.match(copied, /id="copy-3-records"/u);
  assert.equal([...copied.matchAll(/<main\b/gu)].length, 1);
  assert.doesNotMatch(text("directory/drawer.html"), /Переименовать/u);
  assert.match(
    text("combined/DECISION.md"),
    /directory\/index.html#editor @ [a-f0-9]{64}/u,
  );
});

test("библиотека находит именные части, не раздаёт содержимое и сохраняет связи полей двух копий", (t) => {
  const { root, draft, file } = fixture(t);
  draft.save(draft.result.expected);
  const body =
    '<div data-composition="field" data-composition-label="Сумма"><label for="sum">Сумма</label><input id="sum" aria-errormessage="error" value="Скрытая подсказка"><span id="error">Ошибка</span></div>';
  writeFileSync(file("directory/field.html"), body);
  const library = compositionLibrary(root, "web");
  assert.equal(library.entries.length, 4);
  const sample = library.entries.find((entry) =>
    entry.file.endsWith("/field.html"),
  );
  assert.deepEqual(sample?.parts, [{ part: "field", label: "Сумма" }]);
  assert.equal(JSON.stringify(library).includes("Скрытая подсказка"), false);
  assert.deepEqual(namedParts(body + body), []);
  const parent = "<html><body></body></html><!-- </body> -->";
  const page = compose(
    compose(parent, body, "field", true, 1),
    body,
    "field",
    true,
    2,
  );
  for (const n of [1, 2]) {
    assert.ok(page.includes('for="copy-' + n + '-sum"'));
    assert.ok(page.includes('id="copy-' + n + '-sum"'));
    assert.ok(page.includes('aria-errormessage="copy-' + n + '-error"'));
  }
  assert.ok(page.endsWith("</div></body></html><!-- </body> -->"));
});

test("выбор записывает причину и единственный вариант, при конфликте или сбое записи не теряет правки", (t) => {
  const { root, project, text, file, draft, manifest } = fixture(t);
  draft.save(draft.result.expected);
  const original = text("directory/DECISION.md");
  const before = readFileSync(manifest, "utf8");
  const args = [
    "directory",
    "drawer.html",
    "--resources",
    "--title=Список",
    "--reason=Видна вся строка",
  ];
  const publish = (...flags: string[]) =>
    publishDesign(root, [...args, ...flags], "web");
  const plan = JSON.parse(publish("--dry-run"));
  assert.match(plan.diff, /Видна вся строка/u);
  assert.deepEqual(plan.resources, ["drawer.html"]);
  assert.equal(text("directory/DECISION.md"), original);
  const apply = () => publish("--expected", plan.expected);
  writeFileSync(file("directory/DECISION.md"), original + "\n");
  assert.throws(apply, /Подготовьте новый diff/u);
  writeFileSync(file("directory/DECISION.md"), original);
  const data = join(project, "opendesign-build", "catalog-data.js");
  mkdirSync(data, { recursive: true });
  assert.throws(apply);
  assert.equal(text("directory/DECISION.md"), original);
  assert.equal(readFileSync(manifest, "utf8"), before);
  rmSync(data, { recursive: true });
  assert.equal(apply(), "prototypes/directory/drawer.html");
  const item = JSON.parse(readFileSync(manifest, "utf8")).artifacts.directory;
  assert.equal(item.version, readDecision(file("directory"), "drawer.html"));
  assert.match(item.version, /^html-[a-f0-9]{12}$/u);
  assert.equal(
    text("directory/DECISION.md").includes("Видна вся строка"),
    true,
  );
  assert.equal(item.entry, "drawer.html");
  assert.deepEqual(item.variantFiles, []);
  assert.doesNotMatch(readFileSync(manifest, "utf8"), /dialog\.html/u);
  assert.match(text("directory/dialog.html"), /Список/u);
});

test("ответвление сохраняет ресурсы, которые JavaScript загружает в выбранный iframe", (t) => {
  const { selected, text, file, draft, input, manifest } = fixture(t);
  draft.save(draft.result.expected);
  const branch = (entry = "index.html") =>
    prepareConcept(selected, {
      ...input,
      slug: "fork",
      from: "prototypes/directory/" + entry,
      layouts: undefined,
    });
  const publish = (variantFiles?: string[]) =>
    writeFileSync(
      manifest,
      JSON.stringify({
        artifacts: {
          directory: {
            entry: "index.html",
            files: ["drawer.html", "old.js"],
            fixtures: ["people"],
            variantFiles,
          },
        },
      }),
    );
  const html =
    '<iframe></iframe><script>frames[0].location="child/grid.html"</script>';
  writeFileSync(file("directory/index.html"), html);
  mkdirSync(file("directory/child"));
  writeFileSync(
    file("directory/child/grid.html"),
    '<link rel="stylesheet" href="grid.css">',
  );
  writeFileSync(file("directory/child/grid.css"), "body{}");
  writeFileSync(file("directory/child/Inter-LICENSE.txt"), "OFL");
  writeFileSync(file("directory/lookup.js"), "export const rows = [];");
  writeFileSync(file("directory/old.js"), "throw Error()");

  publish();
  const ambiguous = branch();
  assert.match(ambiguous.result.warning!, /old\.js.*variantFiles/u);
  assert.equal(ambiguous.result.files.length, 2);

  publish(["child/grid.html", "lookup.js", "child/Inter-LICENSE.txt"]);
  assert.throws(() => ambiguous.save(ambiguous.result.expected), /новый diff/u);
  assert.equal(branch("drawer.html").result.files.length, 2);
  const fork = branch();
  assert.equal(fork.result.warning, undefined);
  const saved = fork.save(fork.result.expected);
  assert.equal(saved.files.length, 6);
  for (const name of [
    "index.html",
    "child/grid.html",
    "child/grid.css",
    "child/Inter-LICENSE.txt",
    "lookup.js",
  ]) {
    assert.equal(text("fork/" + name), text("directory/" + name));
  }
  assert.equal(text("directory/index.html"), html);
  assert.throws(() => text("fork/old.js"));
  assert.throws(() => text("fork/drawer.html"));
});

test("ресурсы выбранного варианта проходят те же проверки путей и типов", (t) => {
  const { selected, file, draft, input, manifest } = fixture(t);
  draft.save(draft.result.expected);
  writeFileSync(file("directory/private.txt"), "Черновик");
  for (const path of ["../directory/index.html", "missing.js", "private.txt"]) {
    writeFileSync(
      manifest,
      JSON.stringify({
        artifacts: {
          directory: { entry: "index.html", files: [], variantFiles: [path] },
        },
      }),
    );
    assert.throws(() =>
      prepareConcept(selected, {
        ...input,
        slug: "fork",
        from: "prototypes/directory/index.html",
        layouts: undefined,
      }),
    );
  }
});

test("ветка забирает транзитивный CSS и изображения, не соседние файлы и не чужие сценарии", (t) => {
  const { root, selected, text, file, draft, input } = fixture(t);
  draft.save(draft.result.expected);
  const entry = "directory/index.html";
  writeFileSync(
    file(entry),
    text(entry).replace(
      "</head>",
      '<link rel="stylesheet" href="ui.css"></head>',
    ),
  );
  writeFileSync(
    file("directory/ui.css"),
    'body{background-image:url("image.svg")}',
  );
  writeFileSync(file("directory/image.svg"), "<svg/>");
  const branch = prepareConcept(selected, {
    ...input,
    slug: "fork",
    from: "prototypes/" + entry,
    layouts: undefined,
  });
  branch.save(branch.result.expected);
  const plan = JSON.parse(
    publishDesign(
      root,
      ["fork", "--resources", "--reason=Макет проверен", "--dry-run"],
      "web",
    ),
  );
  assert.deepEqual(plan.resources, ["index.html", "ui.css", "image.svg"]);
  assert.equal(text("fork/image.svg"), "<svg/>");
  assert.throws(() => text("fork/dialog.html"));
  const rootPage = '<body><div data-composition="part"></div></body>';
  for (const body of [
    "<script></script>",
    '<a onclick="f()">x</a>',
    '<img src="a.png">',
  ]) {
    assert.throws(() =>
      compose(
        rootPage,
        rootPage.replace("</div>", body + "</div>"),
        "part",
        true,
        1,
      ),
    );
  }
  assert.throws(() =>
    prepareConcept(selected, {
      ...input,
      slug: "unsafe",
      from: "prototypes/directory/../profile/index.html",
      layouts: undefined,
    }),
  );
});
