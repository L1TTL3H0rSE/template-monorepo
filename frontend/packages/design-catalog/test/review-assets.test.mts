import assert from "node:assert/strict";
import test from "node:test";

import { reviewResources } from "../src/cli/review-assets.mts";
import { reviewVerdict } from "../src/cli/review-verdict.mts";
import { sha256 } from "../src/snapshot.mts";

function bundle(id: string) {
  const base = "opendesign-build/";
  const entry = base + "frame.html";
  const a = base + "assets/";
  const loader = "frame-" + id + ".js";
  const selected = "Profile.frame-" + id + ".js";
  const style = "Profile-" + id + ".css";
  const other = "List.frame-" + id + ".js";
  const data: Record<string, string> = {
    [entry]:
      '<script type="module" src="./assets/' +
      loader +
      '"></script><link rel="stylesheet" href="./assets/' +
      style +
      '">',
    [a + loader]:
      'const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["./' +
      selected +
      '","./' +
      style +
      '","./' +
      other +
      '"])))=>i.map(i=>d[i]);\n' +
      "export const profile=()=>import(`./" +
      selected +
      '`);export const list=()=>import("./' +
      other +
      '")',
    [a + selected]:
      'import "./' + loader + '";export {profile} from "./' + loader + '";',
    [a + style]: ".profile{gap:4px}",
    [a + other]: 'export const title="Список ' + id + '"',
    [a + "icons.svg"]: "<svg/>",
  };
  const loaded = new Set(
    Object.keys(data).filter((path) => path !== a + other),
  );
  function index() {
    const files = Object.fromEntries(
      Object.entries(data).map(([path, value]) => [path, sha256(value)]),
    );
    return reviewResources(files, (path) => Buffer.from(data[path]!));
  }
  function evidence(side: "html" | "vue" = "vue") {
    return sha256(JSON.stringify(index()(side, loaded)));
  }
  return {
    data,
    loaded,
    entry,
    loader: a + loader,
    selected: a + selected,
    style: a + style,
    other: a + other,
    index,
    evidence,
  };
}
const before = bundle("ABCDef_1");
const current = () => bundle("gh-ijk42");

function adopt(after: ReturnType<typeof bundle>) {
  const capture = { status: "ok" as const, image: "совпали.png" };
  return reviewVerdict({
    oldVue: { ...capture, dependencies: before.evidence() },
    vue: { ...capture, dependencies: after.evidence() },
    html: capture,
    oldHtml: capture,
    purpose: "implementation",
    baseline: true,
    legacy: false,
    inventory: false,
    intent: "adopt",
    comparison: { equal: true },
  });
}

test("пересборка соседнего экрана не меняет выбранный Vue, HTML сравнивается побайтно", () => {
  const after = current();
  after.loaded.delete(after.entry);
  after.loaded.add(after.entry);
  assert.equal(after.evidence(), before.evidence());
  assert.equal(adopt(after).verified, true);
  assert.notEqual(after.evidence("html"), before.evidence("html"));
});

test("при тех же пикселях adopt запрещает изменения загруженных JS, CSS и списка ресурсов", () => {
  for (const edit of [
    (f: ReturnType<typeof bundle>) => {
      f.data[f.selected] += "export const limit=2";
    },
    (f: ReturnType<typeof bundle>) => {
      f.data[f.style] += ".profile:focus{color:red}";
    },
    (f: ReturnType<typeof bundle>) => {
      f.data[f.loader] += ";console.log(1)";
    },
    (f: ReturnType<typeof bundle>) => {
      f.loaded.add(f.other);
    },
    (f: ReturnType<typeof bundle>) => {
      f.loaded.delete(f.style);
    },
  ]) {
    const after = current();
    edit(after);
    const result = adopt(after);
    assert.equal(result.implementationInputsChanged, true);
    assert.equal(result.strictFailure, true);
  }
});

test("пути в тексте, строках JS, комментариях и неподтверждённых импортах остаются значимыми", () => {
  for (const text of [
    (url: string) => 'export const caption="' + url + '"',
    (url: string) => 'const links=["' + url + '"]',
    (url: string) => '// import("' + url + '")',
    (url: string) => 'import("' + url.replace("List.frame", "unknown") + '")',
  ]) {
    const versions = [bundle("ABCDef_1"), current()];
    const signatures = versions.map((f) => {
      f.data[f.loader] += ";" + text("./" + f.other.split("/").at(-1));
      return f.evidence();
    });
    assert.notEqual(signatures[0], signatures[1]);
  }
  const link = (f: ReturnType<typeof bundle>) => {
    f.data[f.entry] += "<p>./assets/" + f.loader.split("/").at(-1) + "</p>";
    return f.evidence();
  };
  assert.notEqual(link(bundle("ABCDef_1")), link(current()));
});

test("дубли имени чанка, другая цель импорта и подмена файла исключают нормализацию", () => {
  const after = current();
  after.data[after.selected.replace("gh-ijk42", "87654321")] =
    "export default 5";
  assert.equal(adopt(after).verified, false);
  const target = current();
  target.data[target.loader] = target.data[target.loader]!.replaceAll(
    "Profile.frame-",
    "List.frame-",
  );
  assert.equal(adopt(target).verified, false);
  const changed = current();
  const verify = changed.index();
  changed.data[changed.entry] += " ";
  assert.throws(
    () => verify("vue", changed.loaded),
    /Содержимое ревизии изменено/u,
  );
});
