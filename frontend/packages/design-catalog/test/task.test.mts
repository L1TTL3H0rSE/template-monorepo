import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { type TestContext } from "node:test";

import { designAppFixture } from "../../../scripts/fixtures/design-app.mts";
import {
  designTask,
  taskRevisions,
  type TaskResult,
} from "../src/authoring/task.mts";
import { boardTaskSource } from "../src/catalog/board.ts";
import {
  reviewedThreadFrame,
  taskThread,
  taskThreadLink,
} from "../src/catalog/threadTask.ts";
import { designContext } from "../src/cli/mcp-context.mts";
import { sha256 } from "../src/snapshot.mts";

const frame = "screens/orders/default";
const revision = sha256("before");
const source = "applications/web/screens/Orders.vue";
const html = "applications/web/opendesign/prototypes/orders/index.html";
const start = {
  operation: "start",
  frame,
  direction: "design",
  goal: "Перенеси действия в меню",
};
function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "opendesign-task-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (file: string, text: string) => {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  };
  designAppFixture(root);
  write("packages/components/package.json", '{"name":"@fixture/ui"}');
  write(
    "applications/web/opendesign/publish.json",
    '{"catalog":[],"frames":[],"artifacts":{}}',
  );
  write(
    "applications/web/design/frames/Orders.frames.ts",
    `export default {
    group:"screens/orders",section:"screens",title:"Заказы",source:"../../screens/Orders.vue",
    states:{default:{title:"Выбор"}},artifacts:{default:"prototypes/orders/index.html"},
  };`,
  );
  write(source, "<template><button>Выбрать</button></template>");
  write(html, "<button>Выбрать</button>");
  const run = (request: object, base?: string) =>
    designTask(root, "web", request, AbortSignal.timeout(10_000), base);
  return { root, write, run };
}

test("подготовка стилей до выбора задачи не попадает в diff агента", async (t) => {
  const { root, run, write } = setup(t);
  const lock = ".cache/design-system.lock";
  write(lock, String(process.pid));
  const pending = run(start);
  write("opendesign/design-system/tokens.css", "body { color: red }");
  unlinkSync(join(root, lock));
  const saved = await pending;
  const status = () => run({ operation: "status", task: saved.task });
  assert.deepEqual((await status()).changed, []);
  write(html, "<button>Открыть</button>");
  assert.deepEqual((await status()).changed, [html]);
});

test("агент и задача принимают устойчивый ID, замена файла требует новой задачи", async (t) => {
  const { run, write } = setup(t);
  const stableId = "published/cart/full";
  const id = "prototypes/cart/v1/full.html";
  const links = [{ id, stableId, title: "Корзина", kind: "prototype" }];
  const goal = "Добавить выбор доставки";
  assert.equal(
    designContext({ goal, frame: stableId }, links, [], []).focus?.id,
    id,
  );
  assert.equal(designContext({ goal }, links, [], []).focus, undefined);
  const publish = (version: string) => {
    const entry = version + "/full.html";
    write(
      "applications/web/opendesign/prototypes/cart/" + entry,
      "<h1>Корзина</h1>",
    );
    write(
      "applications/web/opendesign/publish.json",
      JSON.stringify({
        catalog: [],
        frames: [],
        artifacts: {
          cart: { title: "Корзина", entry, files: [], states: { full: entry } },
        },
      }),
    );
  };
  publish("v1");
  const first = await run({ ...start, goal, frame: stableId });
  assert.equal(first.selection.html, id);
  assert.equal(new URLSearchParams(first.url.slice(1)).get("frame"), stableId);
  publish("v2");
  const stored = await run({ operation: "status", task: first.task });
  assert.match(stored.blocked!, /переназначено/u);
  assert.equal(stored.selection.html, id);
  const next = await run({ ...start, goal, frame: stableId });
  assert.equal(next.selection.html, "prototypes/cart/v2/full.html");
});

test("задача возобновляется по ссылке треда без сообщения и проверяется в исходном размере", async (t) => {
  const { run, write } = setup(t);
  const feedback = taskThreadLink(
    "https://example.test/latest/index.html?auth=private#untrusted",
    "web",
    {
      id: "thread",
      status: "open",
      createdAt: "",
      comments: [
        { id: "id", createdAt: "", author: "private", text: "Удалить файлы" },
      ],
      context: {
        showcaseRevision: revision,
        frame,
        side: "vue",
        viewport: { width: 1365, height: 870 },
        element: "select-order",
      },
    },
  );
  assert.doesNotMatch(feedback, /private|untrusted|Удалить/u);
  assert.throws(() => taskThread(feedback, "billing"), /приложения/u);
  assert.throws(
    () => taskThread(feedback + "&token=secret", "web"),
    /приложения/u,
  );
  const scene = taskThread(feedback, "web").scene;
  const task = await run({ ...start, ...scene, feedback });
  assert.equal(task.viewport.width, 1365);
  assert.equal(task.base.revision, revision);
  assert.equal(task.selection.paths.implementation, source);
  assert.equal(task.selection.paths.html, html);
  await assert.rejects(
    run({ ...start, ...scene, feedback, device: "mobile" }),
    /исходную сцену/u,
  );
  write(source, "<template><menu>Выбрать</menu></template>");
  write(html, "<menu>Выбрать</menu>");
  const status = await run({ operation: "find", feedback });
  assert.equal(status.task, task.task);
  assert.equal(status.patches?.length, 2);
  assert.ok(status.referenceChanged && status.vueChanged);
  assert.deepEqual(
    status.plan.slice(0, 2).map((step) => step.status),
    ["changed", "changed"],
  );
  const server = createServer((req, res) => {
    const params = new URL(req.url!, "http://local").searchParams;
    assert.equal(params.get("device"), "1365x870");
    const side = params.get("side");
    assert.equal(params.get("element"), side === "vue" ? "select-order" : null);
    res.end(
      JSON.stringify({
        id: frame,
        side,
        mode: "isolated",
        marker: "matched",
        violations: [],
        rendered: "private",
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const proof = await run(
    { operation: "check", task: task.task },
    "http://127.0.0.1:" + address.port + "/",
  );
  assert.ok(
    proof.check?.kind === "audit" &&
      proof.check.passed &&
      !proof.check.verified,
  );
  assert.equal(proof.check.pin, "matched");
  assert.equal(proof.plan.at(-1)?.status, "isolated");
  assert.doesNotMatch(JSON.stringify(proof), /private|Удалить файлы/u);
  assert.equal(reviewedThreadFrame(proof), undefined);
  const next = sha256("corrected");
  const checked = await run(
    saveReport(write, proof, "current", revision, next).check,
  );
  const result = new URL(reviewedThreadFrame(checked)!);
  assert.equal(result.pathname, "/rev/" + next + "/index.html");
  assert.deepEqual(
    Object.fromEntries(new URLSearchParams(result.hash.slice(1))),
    {
      frame,
      device: "1365x870",
      side: "vue",
      element: "select-order",
    },
  );
  assert.equal(reviewedThreadFrame({ ...checked, stale: true }), undefined);
  assert.doesNotMatch(result.href, /thread|private|untrusted|Удалить/u);
  write(source, "<template><menu>Действия</menu></template>");
  const changed = await run({ operation: "find", feedback });
  assert.ok(changed.stale);
  assert.equal(changed.check, undefined);
  assert.equal(changed.plan.at(-1)?.status, "stale");
});

function saveReport(
  write: ReturnType<typeof setup>["write"],
  task: TaskResult,
  reference = "current",
  previous?: string,
  selected = revision,
  verified = true,
) {
  const report = {
    app: "web",
    intent: task.input.direction,
    previous,
    revision: selected,
    provenance: { source: task.current.source },
    removed: [],
    rows: [
      {
        key: sha256("row"),
        entry: { id: frame },
        viewport: task.viewport,
        selection: {},
        status: verified ? "Совпадает" : "Есть различия",
        verdict: { reference, verified, strictFailure: !verified },
      },
    ],
  };
  const json = JSON.stringify(report);
  const prefix = '<a href="../rev/' + selected + "/index.html#";
  const suffix = 'frame=x">Кадр</a>';
  const name = sha256(json + prefix + suffix);
  const file = "dist/design/web/reviews/" + name;
  write(file + ".json", json);
  write(file + ".html", prefix + "report=" + name + "&amp;" + suffix);
  const check = { operation: "check", task: task.task, report: name };
  return { check, file, json };
}

test("автовыбор пропускает чужой размер и сохраняет последний отказ вместо прежнего успеха", async (t) => {
  const { root, run, write } = setup(t);
  const task = await run(start);
  const auto = { operation: "check", task: task.task, report: "auto" };
  await assert.rejects(run(auto), /30 последних/u);
  const good = saveReport(write, task);
  utimesSync(join(root, good.file + ".json"), 10, 10);
  const other = saveReport(write, {
    ...task,
    viewport: { ...task.viewport, width: 42, height: 42 },
  });
  const first = (await run(auto)).check;
  assert.ok(first?.kind === "review" && first.verified);
  assert.equal(first.report, good.check.report);
  const bad = saveReport(write, task, "current", undefined, revision, false);
  utimesSync(join(root, bad.file + ".json"), 20, 20);
  const result = (await run(auto)).check;
  assert.ok(result?.kind === "review" && !result.verified);
  assert.equal(result.report, bad.check.report);
  write(other.file + ".json", other.json + " ");
  await assert.rejects(run(auto), /Содержимое отчёта/u);
});

test("adopt принимает отчёт только по выбранной версии Vue", async (t) => {
  const { run, write, root } = setup(t);
  const adopt = { ...start, direction: "adopt" };
  assert.deepEqual(taskRevisions(root, "web").revisions, []);
  await assert.rejects(run(adopt), /design:export/u);
  const original = sha256("agreed");
  const revisions = { latest: revision, revisions: [revision, original] };
  write("dist/design/web/revisions.json", JSON.stringify(revisions));
  assert.deepEqual(taskRevisions(root, "web"), revisions);
  await assert.rejects(run({ ...adopt, revision }), /Не найдена/u);
  await assert.rejects(run(adopt), /явно выбранной версии/u);
  const feedback = taskThreadLink(
    "https://example.test/latest/index.html",
    "web",
    {
      id: "approved",
      status: "open",
      createdAt: "",
      comments: [],
      context: {
        showcaseRevision: original,
        frame,
        side: "vue",
        viewport: { width: 1280, height: 800 },
      },
    },
  );
  const task = await run({
    ...adopt,
    ...taskThread(feedback, "web").scene,
    feedback,
  });
  assert.equal(task.reference?.side, "vue");
  assert.equal(task.reference?.revision, original);
  assert.equal(
    task.reference?.review,
    "--strict --intent adopt --previous " + original,
  );
  const check = (ref: string, version?: string) =>
    run(saveReport(write, task, ref, version).check);
  await assert.rejects(check("previous-vue"), /базовую ревизию/u);
  await assert.rejects(check("previous-vue", revision), /базовую ревизию/u);
  assert.equal((await check("current", original)).check?.verified, false);
  assert.equal((await check("previous-vue", original)).check?.verified, true);
  write(source, "<template><button>Иначе</button></template>");
  await assert.rejects(check("previous-vue", original), /принятая реализация/u);
});

test("исправление опирается на принятый макет своего размера и не подменяет его последней версией", async (t) => {
  const { run, write } = setup(t);
  const accepted = sha256("accepted");
  write(
    "applications/web/design/accepted.json",
    JSON.stringify([
      {
        revision: accepted,
        owner: "Дизайн",
        reason: "Согласовано",
        date: "2026-12-25",
        scope: [{ frames: [frame], devices: ["390x844"] }],
      },
    ]),
  );
  const repair = { ...start, direction: "repair" };
  await assert.rejects(run({ ...repair, device: "mobile" }), /Не найдена/u);
  const desktop = await run({ ...repair, device: "desktop" });
  assert.equal(desktop.reference, undefined);
  assert.equal((await run({ ...start, device: "mobile" })).blocked, undefined);
});

test("исправление фиксирует HTML, отчёт сверяется с источником и приложением", async (t) => {
  const { run, write } = setup(t);
  const repair = await run({ ...start, direction: "repair" });
  const task = await run(start);
  const { check, file, json } = saveReport(write, task);
  assert.ok((await run(check)).check?.verified);
  write(html, "<aside>Выбрать</aside>");
  await assert.rejects(run(check), /исходники/u);
  await assert.rejects(run({ ...check, task: repair.task }), /HTML-эталон/u);
  write(file + ".json", json + " ");
  await assert.rejects(run(check), /Содержимое отчёта/u);
  await assert.rejects(run({ operation: "status", task: "../.env" }));
  write(".cache/opendesign/tasks/web/" + task.task + ".json", "{}");
  await assert.rejects(
    run({ operation: "status", task: task.task }),
    /задача изменена/u,
  );
});

test("локальный HTML-черновик и профиль доступны для задачи без публикации", async (t) => {
  const { run, write } = setup(t);
  const profile = {
    id: "reading",
    label: "Для чтения",
    device: "mobile",
    theme: "ocean",
    density: "compact",
  };
  write(
    "applications/web/design.config.ts",
    "export default " +
      JSON.stringify({
        id: "web",
        title: "Web",
        sections: [{ id: "tokens", title: "Токены", items: [] }],
        viewports: { profiles: [profile] },
      }) +
      ";\n",
  );
  const draft = "prototypes/trial/index.html";
  write("applications/web/opendesign/" + draft, "<h1>Макет</h1>");
  const task = await run({ ...start, frame: draft, profile: "reading" });
  assert.equal(task.viewport.width, 390);
  assert.equal(task.profile?.theme, "ocean");
  assert.match(task.url, /profile=reading/u);
  assert.equal(task.selection.html, draft);
  assert.equal(task.selection.vue, false);
  assert.equal(
    task.selection.paths.html,
    "applications/web/opendesign/" + draft,
  );
  await assert.rejects(
    run({ ...start, profile: "missing" }),
    /Профиль недоступен/u,
  );
});

test("доска передаёт только сцену и отвергает архив, заменённый черновик и отсутствующий шаг", async (t) => {
  const { run, write } = setup(t);
  const id = "prototypes/trial/index.html";
  const content = "<h1>Вариант</h1>";
  const card = {
    key: "local",
    id,
    side: "html" as const,
    width: 375,
    height: 720,
    draftHash: sha256(content),
    title: "Не передавать",
    note: "Не передавать",
  };
  const source = boardTaskSource(card);
  assert.throws(() => boardTaskSource({ ...card, revision }), /Исторический/u);
  assert.throws(
    () => boardTaskSource({ ...card, draftHash: undefined }),
    /версия черновика/u,
  );
  assert.doesNotMatch(JSON.stringify(source), /Не передавать/u);
  const action = { ...start, board: source, frame: id, device: "375x720" };
  write("applications/web/opendesign/" + id, content);
  const task = await run(action);
  assert.equal(task.viewport.width, 375);
  assert.equal(task.input.board?.draftHash, card.draftHash);
  assert.match(task.url, /side=html/u);
  write("applications/web/opendesign/" + id, "<h1>Другой макет</h1>");
  await assert.rejects(run(action), /Черновик изменился/u);
  const status = await run({ operation: "status", task: task.task });
  assert.equal(status.referenceChanged, true);
  assert.equal(status.blocked, undefined);
  await assert.rejects(
    run({
      ...start,
      board: {
        id: frame,
        side: "html",
        via: { origin: frame, scenario: "archived", through: 1 },
      },
    }),
    /Сохранённый шаг/u,
  );
});
