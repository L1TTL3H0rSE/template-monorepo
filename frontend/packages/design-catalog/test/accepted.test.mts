import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import test, { type TestContext } from "node:test";
import { brotliCompressSync, brotliDecompressSync } from "node:zlib";

import { designAppFixture } from "../../../scripts/fixtures/design-app.mts";
import {
  acceptedChecks,
  acceptedRevisions,
  acceptedStates,
  groupChecks,
  packRevision,
  readAccepted,
  restoreRevision,
  type Approval,
} from "../src/accepted.mts";
import { acceptedFor } from "../src/catalog/acceptedStates.ts";
import { acceptedPlan, prepareAcceptance } from "../src/cli/acceptance.mts";
import { workspace } from "../src/cli/workspace.mts";
import { assembleCatalog, withPublication } from "../src/model.ts";
import { publishRevision } from "../src/revisions.mts";
import {
  archivedCatalog,
  sha256,
  snapshotBundle,
  workspaceProvenance,
} from "../src/snapshot.mts";
import { quickSizes } from "../src/viewports.ts";

const list = "screens/orders/list";
const empty = "screens/orders/empty";
const phone = { width: 390, height: 844 };
const desktop = { width: 1280, height: 800 };
const signed = { owner: "Команда продукта", reason: "Согласовали вид" };
// Не UTF-8: такие файлы архив хранит отдельно от текста.
const image = Buffer.from([0x89, 0x50, 0xff, 0x00, 0xfe]);

function setup(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "opendesign-accept-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  designAppFixture(root);
  const write = (file: string, content: string | Buffer) => {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  };
  write("packages/components/package.json", '{"name":"@fixture/ui"}');
  const selected = workspace(root, "web");
  function publish(style: string, ids = [list, empty]) {
    mkdirSync(join(root, "dist/design"), { recursive: true });
    const staging = mkdtempSync(join(root, "dist/draft-"));
    const next = join(staging, "next");
    mkdirSync(next);
    writeFileSync(join(next, "__design_project.json"), '{"id":"web"}');
    writeFileSync(join(next, "tokens.css"), style);
    writeFileSync(join(next, "photo.png"), image);
    const catalog = {
      ...assembleCatalog(
        [
          {
            group: "screens/orders",
            title: "Заказы",
            section: "screens",
            description: "Список",
            order: 0,
            states: Object.fromEntries(
              ids.map((id) => [basename(id), basename(id)]),
            ),
            scenarios: {
              list: [
                {
                  id: "open",
                  title: "Открыть",
                  steps: [{ action: "click", element: "open" }],
                },
              ],
            },
          },
        ],
        [{ id: "screens", title: "Экраны", items: [] }],
      ),
      viewports: { options: quickSizes, compact: 480 },
    };
    snapshotBundle(
      root,
      "web",
      next,
      catalog,
      withPublication(
        catalog,
        { artifacts: {}, frames: ids, catalog: [] },
        true,
      ),
      workspaceProvenance(root, "web"),
    );
    const revision = basename(
      publishRevision(staging, next, join(root, "dist/design/web")),
    );
    rmSync(staging, { recursive: true, force: true });
    return revision;
  }
  function row(
    frame: string,
    viewport = phone,
    { verdict = {}, html = {}, purpose = "implementation" } = {},
  ) {
    return {
      key: sha256(JSON.stringify([frame, viewport])),
      entry: { id: frame },
      viewport,
      selection: { htmlFrame: frame },
      coverage: { purpose },
      status: "На ревью",
      html: { status: "ok", image: "x.png", violations: [], ...html },
      verdict: { design: "changed", verified: false, ...verdict },
    };
  }
  function report(revision: string, rows: object[], rest: object = {}) {
    const json = JSON.stringify({
      app: "web",
      intent: "design",
      revision,
      removed: [],
      groups: [],
      rows,
      ...rest,
    });
    const id = sha256(json);
    write(`dist/design/web/reviews/${id}.json`, json);
    write(`dist/design/web/reviews/${id}.html`, "");
    return id;
  }
  const prepare = (request: object) =>
    prepareAcceptance(selected, { ...signed, ...request });
  const apply = (request: object) => {
    const { result, save } = prepare(request);
    return save(result.expected);
  };
  const bases = () =>
    Object.fromEntries(
      [...acceptedChecks(readAccepted(selected.directory)).values()].map(
        ({ check, approval }) => [
          check.frame + " " + check.device,
          approval.revision,
        ],
      ),
    );
  return { root, selected, write, publish, row, report, prepare, apply, bases };
}

test("журнал: последняя запись действует только в своих условиях", () => {
  const [first, second] = [sha256("1"), sha256("2")];
  const entry = (
    revision: string | undefined,
    scope: Approval["scope"],
  ): Approval => ({
    ...signed,
    date: "2026-12-25",
    ...(revision ? { revision } : {}),
    scope,
  });
  const devices = ["1280x800", "390x844"];
  const entries = [
    entry(first, [
      { frames: [list, empty], devices },
      { frames: [list], devices, scenario: "open", through: "1" },
    ]),
    entry(second, [{ frames: [list], devices: ["390x844"] }]),
  ];
  const states = acceptedStates(entries);
  const base = (frame: string, viewport: typeof phone, fixture?: string) =>
    acceptedFor(states, frame, viewport, { fixture, initial: "orders" });
  assert.equal(base(list, phone)?.revision, second);
  assert.equal(base(list, phone)?.previous, first);
  assert.equal(base(list, phone, "orders")?.revision, second);
  assert.equal(base(list, phone, "other"), undefined);
  assert.equal(base(list, desktop)?.revision, first);
  assert.equal(base(empty, phone)?.revision, first);
  // Имена и причины остаются в репозитории.
  assert.doesNotMatch(JSON.stringify(states), /Команда|Согласовали/u);
  const checks = [...acceptedChecks(entries).values()].map((x) => x.check);
  assert.deepEqual(groupChecks(checks), [
    { frames: [list, empty], devices },
    { frames: [list], devices, scenario: "open", through: "1" },
  ]);
  entries.push(entry(undefined, [{ frames: [list], devices }]));
  assert.equal(acceptedChecks(entries).size, 4);
  assert.deepEqual(acceptedRevisions(entries), [first]);
});

test("архив возвращает ревизию байт в байт и отвергает подмену", (t) => {
  const { root, selected, publish, write } = setup(t);
  const revision = publish("a{}");
  const { path, bytes } = packRevision(root, "web", revision);
  const archive = "applications/web/" + path;
  const files = archivedCatalog(root, "web", revision).files;
  assert.throws(
    () => packRevision(root, "web", publish("a{}\r\n")),
    /концы строк LF[^\n]+: tokens\.css$/u,
  );
  const clean = () => {
    rmSync(join(root, "dist"), { recursive: true, force: true });
  };
  clean();
  assert.equal(restoreRevision(selected, revision), false);
  write(archive, bytes);
  assert.equal(restoreRevision(selected, revision), true);
  const restored = archivedCatalog(root, "web", revision);
  assert.deepEqual(restored.files, files);
  assert.ok(restored.replayAvailable);
  assert.deepEqual(readFileSync(join(restored.dir, "photo.png")), image);

  // Потерянные шаги возвращаются, даже если сама ревизия осталась на диске.
  rmSync(join(root, "dist/design-replay"), { recursive: true });
  assert.equal(restoreRevision(selected, revision), true);
  assert.ok(archivedCatalog(root, "web", revision).replayAvailable);

  const source = JSON.parse(brotliDecompressSync(bytes).toString());
  const broken: Record<string, Buffer> = {
    "другое содержимое": pack({ "tokens.css": "a{color:red}" }),
    "лишний файл": pack({ "extra.css": "" }),
    "выход из папки": pack({ "../outside.css": "" }),
    "чужие шаги": brotliCompressSync(
      JSON.stringify({ ...source, replay: "{}" }),
    ),
    "обрыв файла": bytes.subarray(0, 100),
  };
  function pack(changes: Record<string, string>) {
    return brotliCompressSync(
      JSON.stringify({ ...source, files: { ...source.files, ...changes } }),
    );
  }
  for (const [name, content] of Object.entries(broken)) {
    clean();
    write(archive, content);
    assert.throws(
      () => restoreRevision(selected, revision),
      new RegExp("Повреждён архив принятой ревизии: " + path, "u"),
      name,
    );
    assert.ok(!existsSync(join(root, "dist/design/web/rev", revision)), name);
    assert.ok(!existsSync(join(root, "dist/design/outside.css")), name);
  }
});

test("новая публикация не меняет базу, её меняет только принятие", (t) => {
  const { root, selected, publish, report, row, prepare, apply, bases } =
    setup(t);
  const source = () => workspaceProvenance(root, "web").source;
  const before = source();
  const first = publish("a{}");
  const id = report(first, [row(list), row(list, desktop), row(empty)]);
  const { result, save } = prepare({
    operation: "accept",
    report: id,
    frame: list,
  });
  assert.deepEqual(bases(), {});
  assert.deepEqual(result.files, [
    "applications/web/design/accepted.json",
    `applications/web/design/accepted/${first}.br`,
  ]);
  assert.throws(() => save("0".repeat(64)), /Подготовьте новый diff/u);
  assert.deepEqual(bases(), {});
  save(result.expected);
  const accepted = {
    [list + " 390x844"]: first,
    [list + " 1280x800"]: first,
  };
  assert.deepEqual(bases(), accepted);
  // Иначе принятие само делало бы свою ревизию устаревшей.
  assert.equal(source(), before);

  const second = publish("a{color:red}");
  assert.deepEqual(bases(), accepted);
  const plan = acceptedPlan(selected);
  assert.equal(plan.latest, second);
  assert.deepEqual(plan.awaiting, [empty]);
  assert.deepEqual(
    plan.runs.map((run) => run.args),
    [
      [
        ...["--app", "web", "--strict", "--intent", "repair"],
        ...["--previous", first, "--frame=" + list],
        ...["--device=1280x800", "--device=390x844"],
      ],
    ],
  );

  // Из отчёта берётся одно состояние. Соседнее без изменений остаётся на месте.
  const repair = report(
    second,
    [row(list), row(list, desktop, { verdict: { design: "unchanged" } })],
    { intent: "repair", previous: first },
  );
  const next = apply({ operation: "accept", report: repair, all: true });
  assert.deepEqual(
    next.scope.map(({ device, from, to }) => [device, from, to]),
    [["390x844", first, second]],
  );
  assert.equal(acceptedPlan(selected).runs.length, 2);
  const again = prepare({ operation: "accept", report: repair, all: true });
  assert.deepEqual([again.result.files, again.result.diff], [[], ""]);

  apply({ operation: "restore", frame: list, device: "390x844" });
  assert.deepEqual(bases(), accepted);
  assert.throws(
    () => prepare({ operation: "restore", frame: list, device: "1280x800" }),
    /нет прежней/u,
  );
  // Все три решения и оба архива остаются в журнале.
  assert.equal(readAccepted(selected.directory).length, 3);
  assert.equal(
    readdirSync(join(selected.directory, "design/accepted")).length,
    2,
  );
  apply({ operation: "release", frame: list });
  assert.deepEqual(bases(), {});
});

test("принять можно только увиденный макет", (t) => {
  const { publish, report, row, prepare } = setup(t);
  const revision = publish("a{}");
  const accept = (rows: object[], rest?: object, choice: object = {}) =>
    prepare({
      operation: "accept",
      report: report(revision, rows, rest),
      ...("frame" in choice || "all" in choice ? {} : { frame: list }),
      ...choice,
    });
  // Vue можно привести к макету позже.
  accept([row(list, phone, { verdict: { visual: "different" } })]);
  assert.throws(
    () => accept([row(list, phone, { html: { image: undefined } })]),
    /нет исправного кадра HTML/u,
  );
  assert.throws(
    () => accept([row(list, phone, { html: { status: "failed" } })]),
    /нет исправного кадра HTML/u,
  );
  assert.throws(
    () => accept([row(list, phone, { html: { violations: [{ rule: "x" }] } })]),
    /ошибки доступности/u,
  );
  const tokens = row(empty, phone, { purpose: "documentation" });
  assert.throws(() => accept([tokens], {}, { frame: empty }), /справочник/u);
  const all = accept([row(list), tokens], {}, { all: true });
  assert.deepEqual(
    all.result.scope.map((entry) => entry.frame),
    [list],
  );
  assert.throws(
    () => accept([row(list)], {}, { frame: list, all: true }),
    /одно из/u,
  );

  const previous = sha256("прежний Vue");
  assert.throws(
    () => accept([row(list)], { intent: "adopt", previous }),
    /ещё не совпал/u,
  );
  const adopted = accept([row(list, phone, { verdict: { verified: true } })], {
    intent: "adopt",
    previous,
  });
  assert.match(adopted.result.diff, new RegExp(`"adopted": "${previous}"`));
});

test("исчезнувшее принятое состояние и потерянный архив видны до сверки", (t) => {
  const { selected, publish, report, row, apply } = setup(t);
  const revision = publish("a{}");
  apply({
    operation: "accept",
    report: report(revision, [row(empty)]),
    frame: empty,
  });
  publish("a{}", [list]);
  assert.deepEqual(acceptedPlan(selected).removed, [empty]);
  rmSync(join(selected.root, "dist/design/web/rev", revision), {
    recursive: true,
  });
  rmSync(join(selected.directory, "design/accepted"), { recursive: true });
  assert.equal(restoreRevision(selected, revision), false);
});
