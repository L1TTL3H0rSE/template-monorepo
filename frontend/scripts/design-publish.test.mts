import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { designAppFixture } from "./fixtures/design-app.mts";
import { exportDesign } from "../packages/design-catalog/src/cli/export.mts";
import { publishDesign } from "../packages/design-catalog/src/cli/publish.mts";
import {
  catalogData as serialize,
  withPublication,
  type DesignPublication,
} from "../packages/design-catalog/src/model.ts";
import { projectCatalog } from "../packages/design-catalog/src/project-catalog.mts";

test("выбранный вариант попадает в меню, поиск и экспорт; повторная публикация заменяет выбор", (t) => {
  const frontend = mkdtempSync(join(tmpdir(), "design publish "));
  t.after(() => rmSync(frontend, { recursive: true, force: true }));
  const custom = {
    sections: [
      {
        id: "prototypes",
        title: "Прототипы",
        items: [
          {
            id: "profile",
            title: "Профиль",
            description: "",
            width: 800,
            height: 600,
            controls: [],
            frames: { "": "prototypes/profile/v1/invalid.html" },
          },
        ],
      },
    ],
  };
  const { project } = designAppFixture(frontend, "web", custom.sections);
  const catalogData = (publication: DesignPublication, editable: boolean) =>
    serialize(projectCatalog(frontend), publication, editable, undefined, true);
  const publicationCatalog = (publication: DesignPublication) =>
    withPublication(projectCatalog(frontend), publication);
  const dir = join(project, "prototypes/orders");
  const manifest = join(project, "publish.json");
  const data = join(project, "opendesign-build/catalog-data.js");
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(project, "opendesign-build"));
  mkdirSync(join(project, "design-system"));
  writeFileSync(join(project, "design-system/tokens.css"), "");
  writeFileSync(manifest, JSON.stringify({ catalog: [], artifacts: {} }));
  for (const file of [
    "index.html",
    "compact.html",
    "unused.html",
    "first.css",
    "compact.js",
  ]) {
    writeFileSync(join(dir, file), file.endsWith(".css") ? "main {}" : file);
  }
  const args = ["orders", "--title", "Заказы", "--file", "first.css"];
  function decide(dir: string, entry: string) {
    writeFileSync(
      join(dir, "DECISION.md"),
      `## Задача\nПилот\n## Варианты\n${entry}\n## Выбранный вариант\n${entry}\n## Причина выбора\nСохраняет контекст\n## Версия\nv1\n## Открытые вопросы\nНет.\n`,
    );
  }
  assert.throws(
    () => publishDesign(frontend, args),
    /Для публикации нужен .*orders[/\\]DECISION\.md.*причину выбора/u,
  );
  decide(dir, "index.html");
  const initial = readFileSync(manifest, "utf8");
  const plan = JSON.parse(publishDesign(frontend, [...args, "--dry-run"]));
  assert.match(plan.expected, /^[a-f0-9]{64}$/u);
  assert.match(plan.diff, /\+.*"orders"/u);
  assert.equal(readFileSync(manifest, "utf8"), initial);
  assert.equal(existsSync(data), false);
  const apply = () =>
    publishDesign(frontend, [...args, "--expected", plan.expected]);
  writeFileSync(join(dir, "index.html"), "новый макет");
  assert.throws(apply, /Подготовьте новый diff/u);
  assert.equal(readFileSync(join(dir, "index.html"), "utf8"), "новый макет");
  writeFileSync(join(dir, "index.html"), "index.html");
  writeFileSync(manifest, initial + "\n");
  assert.throws(apply, /Подготовьте новый diff/u);
  assert.equal(readFileSync(manifest, "utf8"), initial + "\n");
  writeFileSync(manifest, initial);
  // Сбой второй записи возвращает исходный манифест и не блокирует повтор.
  mkdirSync(data);
  assert.throws(apply);
  assert.equal(readFileSync(manifest, "utf8"), initial);
  rmSync(data, { recursive: true });
  apply();
  const before = readFileSync(manifest, "utf8");
  publishDesign(frontend, args);
  assert.equal(readFileSync(manifest, "utf8"), before);
  assert.throws(() => publishDesign(frontend, ["orders", "../outside.html"]));
  assert.throws(() =>
    publishDesign(frontend, ["orders", "--file", "absent.js"]),
  );
  assert.equal(readFileSync(manifest, "utf8"), before);
  decide(dir, "compact.html");
  const selected = publishDesign(frontend, [
    "orders",
    "compact.html",
    "--file",
    "compact.js",
  ]);
  assert.equal(selected, "prototypes/orders/compact.html");
  const publication: DesignPublication = JSON.parse(
    readFileSync(manifest, "utf8"),
  );
  assert.equal(readFileSync(data, "utf8"), catalogData(publication, true));
  assert.ok(
    !readFileSync(data, "utf8").includes("prototypes/profile/v1/invalid.html"),
  );
  assert.ok(catalogData(publication, false).includes('"editable":false'));
  const prototypes = publicationCatalog(publication).sections.find(
    (section) => section.id === "prototypes",
  )!;
  assert.deepEqual(
    prototypes.items
      .filter((item) => item.title === "Заказы")
      .map((item) => item.frames[""]),
    [selected],
  );
  const output = exportDesign(frontend, "orders");
  assert.equal(
    readFileSync(join(output, "prototypes/orders/compact.js"), "utf8"),
    "compact.js",
  );
  for (const file of ["first.css", "index.html", "unused.html"]) {
    assert.throws(() => readFileSync(join(output, "prototypes/orders", file)), {
      code: "ENOENT",
    });
  }
  const profile = join(project, "prototypes/profile");
  mkdirSync(join(profile, "v1"), { recursive: true });
  for (const file of ["alternative.html", "v1/invalid.html", "v1/variant.js"]) {
    writeFileSync(join(profile, file), file);
  }
  decide(profile, "v1/invalid.html");
  publishDesign(frontend, [
    "profile",
    "v1/invalid.html",
    "--title",
    "Ошибочное имя",
    "--file",
    "v1/variant.js",
  ]);
  const paired = publicationCatalog(
    JSON.parse(readFileSync(manifest, "utf8")),
  ).sections;
  assert.ok(
    !paired
      .find((section) => section.id === "prototypes")!
      .items.some((item) => item.id === "published/profile"),
  );
  decide(profile, "alternative.html");
  publishDesign(frontend, ["profile", "alternative.html"]);
  const linked = exportDesign(frontend, "profile");
  assert.equal(
    readFileSync(join(linked, "prototypes/profile/v1/variant.js"), "utf8"),
    "v1/variant.js",
  );
  assert.equal(
    readFileSync(join(linked, "prototypes/profile/v1/invalid.html"), "utf8"),
    "v1/invalid.html",
  );
});
