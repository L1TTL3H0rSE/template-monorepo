import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  globSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import test from "node:test";

import { componentId } from "../packages/design-catalog/src/model.ts";

const workspace = resolve(import.meta.dirname, "..");
const library = "packages/components";
const system = "opendesign/design-system";
const primitives = library + "/scripts/design-system/primitives";

function copy(t: test.TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "design-reference-")));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  for (const path of [
    "tsconfig.base.json",
    "opendesign",
    ...["src", "scripts", "design", "package.json", "tsconfig.json"].map(
      (name) => library + "/" + name,
    ),
  ]) {
    cpSync(join(workspace, path), join(root, path), { recursive: true });
  }
  // Ссылки pnpm относительны, и Windows отсчитывает их от пути копии. Поэтому
  // рядом нужны и соседний пакет, и общий node_modules.
  for (const path of [
    "node_modules",
    "packages/design-catalog",
    library + "/node_modules",
  ]) {
    symlinkSync(join(workspace, path), join(root, path), "junction");
  }
  const read = (path: string) => readFileSync(join(root, path), "utf8");
  return {
    root,
    read,
    edit(path: string, change: (source: string) => string) {
      const before = read(path);
      const after = change(before);
      assert.notEqual(after, before, path + ": правка не применилась");
      writeFileSync(join(root, path), after);
    },
    generate() {
      execFileSync(process.execPath, ["scripts/prepare-design-system.mts"], {
        cwd: join(root, library),
        stdio: "pipe",
      });
      return read(system + "/tokens.css");
    },
  };
}

test("правка стилей Vue не меняет согласованный HTML, а общий токен меняет", (t) => {
  const { root, edit, generate } = copy(t);
  const accepted = generate();
  const pages = globSync(system + "/frames/*.html", { cwd: root }).map((file) =>
    basename(file, ".html"),
  );
  const components = globSync(library + "/src/components/*.vue", {
    cwd: root,
  }).filter((file) => pages.includes(componentId(basename(file, ".vue"))));
  assert.equal(components.length, pages.length);
  const styled = globSync(primitives + "/*.scss", { cwd: root }).map((file) =>
    basename(file, ".scss"),
  );
  assert.deepEqual(
    pages.filter((page) => !styled.includes(page)),
    [],
    "Согласованному примитиву нужен свой файл в " + primitives,
  );

  const marker = "--changed-only-in-vue: 17px;";
  for (const file of components) {
    edit(file, (source) =>
      source.replace(
        /(<style lang="scss">[\s\S]*?\n\.[\w-]+ \{)/u,
        "$1" + marker,
      ),
    );
  }
  assert.equal(generate(), accepted);

  // Без собственного файла примитив остаётся черновиком и повторяет Vue.
  const reference = primitives + "/button.scss";
  const styles = readFileSync(join(root, reference), "utf8");
  rmSync(join(root, reference));
  assert.equal(generate().split(marker).length, 2);
  writeFileSync(join(root, reference), styles);

  edit(library + "/src/design-tokens.json", (source) => {
    const tokens = JSON.parse(source);
    tokens.radius.medium.$value.value += 1;
    return JSON.stringify(tokens);
  });
  assert.notEqual(generate(), accepted);
});
