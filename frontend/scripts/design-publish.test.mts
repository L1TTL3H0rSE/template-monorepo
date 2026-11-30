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
import test from "node:test";

import { exportDesign } from "./design-export.mts";
import { publishDesign } from "./design-publish.mts";
import {
  catalogData,
  publicationCatalog,
  type DesignPublication,
} from "../applications/web/design/catalog.ts";

test("выбранный вариант попадает в меню, поиск и экспорт; повторная публикация заменяет выбор", (t) => {
  const frontend = mkdtempSync(join(tmpdir(), "design publish "));
  t.after(() => rmSync(frontend, { recursive: true, force: true }));
  const project = join(frontend, "opendesign");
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
    writeFileSync(join(dir, file), file);
  }
  const args = ["orders", "--title", "Заказы", "--file", "first.css"];
  publishDesign(frontend, args);
  const before = readFileSync(manifest, "utf8");
  publishDesign(frontend, args);
  assert.equal(readFileSync(manifest, "utf8"), before);
  assert.throws(() => publishDesign(frontend, ["orders", "../outside.html"]));
  assert.throws(() =>
    publishDesign(frontend, ["orders", "--file", "absent.js"]),
  );
  assert.equal(readFileSync(manifest, "utf8"), before);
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
