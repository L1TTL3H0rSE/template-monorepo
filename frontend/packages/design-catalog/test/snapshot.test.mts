import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs, {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test, { type TestContext } from "node:test";

import { assembleCatalog, withPublication } from "../src/model.ts";
import { lockPublication, publishRevision } from "../src/revisions.mts";
import {
  archivedCatalog,
  parseSnapshot,
  snapshotBundle,
  snapshotFile,
} from "../src/snapshot.mts";
import { quickSizes } from "../src/viewports.ts";

function directory(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "design-archive-")));
  const site = join(root, "dist/design/demo");
  mkdirSync(join(root, "dist/design"), { recursive: true });
  t.after(() => rmSync(root, { force: true, recursive: true }));
  function stage(content: string) {
    const staging = mkdtempSync(join(root, "draft-"));
    const next = join(staging, "next");
    mkdirSync(next);
    writeFileSync(join(next, "__design_project.json"), '{"id":"demo"}');
    writeFileSync(join(next, "index.html"), content);
    return {
      staging,
      next,
      publish: () => publishRevision(staging, next, site),
    };
  }
  return { root, site, stage };
}

test("публикация хранит свой сценарий отдельно от открытых данных", (t) => {
  const { root, stage } = directory(t);
  const draft = stage("demo");
  const input = {
    ...assembleCatalog(
      [
        {
          group: "screens/person",
          title: "Имя",
          section: "screens",
          description: "Поле",
          order: 0,
          states: { view: "Форма" },
          scenarios: {
            view: [
              {
                id: "edit",
                title: "Изменить",
                steps: [
                  { action: "fill", element: "name", value: "private-name" },
                ],
              },
            ],
          },
        },
      ],
      [{ id: "screens", title: "Экраны", items: [] }],
    ),
    viewports: { options: quickSizes, compact: 480 },
  };
  const id = "screens/person/view";
  const publication = withPublication(
    input,
    { artifacts: {}, frames: [id], catalog: [] },
    true,
  );
  snapshotBundle(root, "demo", draft.next, input, publication, {
    source: "1".repeat(64),
    worktree: "private-worktree",
    commit: undefined,
  });
  const dir = draft.publish();
  const revision = basename(dir);
  const text = readFileSync(join(dir, snapshotFile), "utf8");
  assert.doesNotMatch(text, /private-name|private-worktree/u);
  const snapshot = parseSnapshot(JSON.parse(text), "demo");
  assert.deepEqual(snapshot.scenarioIdsByFrame[id], ["edit"]);
  assert.throws(() => parseSnapshot({ ...snapshot, schemaVersion: 9 }, "demo"));
  assert.throws(() => parseSnapshot(snapshot, "billing"));
  const file = join(root, "dist/design-replay/demo", snapshot.replay + ".json");
  const archived = () => archivedCatalog(root, "demo", revision);
  input.sections[0]!.items[0]!.scenarios = {};
  assert.equal(archived().states[0]?.item.scenarios?.[""]?.[0]?.id, "edit");
  writeFileSync(file, "{}");
  assert.throws(archived, /Повреждён архив сценариев/u);
  unlinkSync(file);
  assert.equal(archived().replayAvailable, false);
  assert.equal(archived().states[0]?.item.scenarios, undefined);
  writeFileSync(join(dir, "index.html"), "new");
  assert.throws(archived, /Содержимое ревизии изменено: \w+\nindex\.html$/u);
  unlinkSync(join(dir, "index.html"));
  assert.throws(archived, /\nindex\.html \(отсутствует\)$/u);
});

test("сбой на любой записи указателя оставляет рабочую ссылку и допускает повтор", (t) => {
  const { site, stage } = directory(t);
  const first = stage("A").publish();
  const current = () =>
    JSON.parse(readFileSync(join(site, "revisions.json"), "utf8")).latest;
  const rename = fs.renameSync;
  // Имитируем миграцию старой публикации. Все пять файлов должны быть заменены.
  const legacy = [
    "index.html",
    "latest/index.html",
    "__design_project.json",
    "latest/__design_project.json",
  ];
  for (let stop = 1; stop <= 6; stop++) {
    for (const file of legacy) {
      writeFileSync(join(site, file), basename(first));
    }
    const candidate = stage("B-" + stop);
    let writes = 0;
    const mock = t.mock.method(
      fs,
      "renameSync",
      (...args: Parameters<typeof rename>) => {
        if (++writes === stop) {
          throw new Error("Сбой записи");
        }
        return rename(...args);
      },
    );
    try {
      syncBuiltinESMExports();
      assert.throws(candidate.publish, /Сбой записи/u);
    } finally {
      mock.mock.restore();
      syncBuiltinESMExports();
    }
    assert.equal(current(), basename(first));
    assert.equal(readFileSync(join(first, "index.html"), "utf8"), "A");
  }
  const second = stage("B-6").publish();
  assert.equal(current(), basename(second));
  assert.match(
    readFileSync(join(site, "latest/index.html"), "utf8"),
    /revisions\.json/u,
  );
  assert.equal(stage("B-6").publish(), second);
  writeFileSync(join(second, "index.html"), "broken");
  assert.throws(stage("B-6").publish, /Повреждён существующий архив/u);
});

test("действующая блокировка исключает второго писателя, завершившаяся снимается", (t) => {
  const { root, stage } = directory(t);
  const lock = join(root, "publication");
  const release = lockPublication(stage("A").staging, lock);
  assert.throws(
    () => lockPublication(stage("B").staging, lock),
    /Уже выполняется/u,
  );
  release();
  const pid = execFileSync(process.execPath, ["-p", "process.pid"], {
    encoding: "utf8",
  }).trim();
  mkdirSync(lock);
  writeFileSync(join(lock, pid + "-" + randomUUID()), "");
  lockPublication(stage("C").staging, lock)();
  assert.equal(existsSync(lock), false);
});
