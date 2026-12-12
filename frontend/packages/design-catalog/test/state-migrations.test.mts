import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

import { stateHistory } from "../src/catalog/stateHistory.ts";
import { catalogStates, stableStateId } from "../src/catalog/states.ts";
import { assembleCatalog, withPublication } from "../src/model.ts";
import {
  migrationsSchema,
  readMigrations,
  stateChanges,
  stateConsumers,
  validateMigrations,
} from "../src/state-migrations.mts";

const source = "screens/checkout/form";
const contact = "screens/checkout/contact";
const pay = "screens/checkout/payment";
const change = {
  reason: "Форму разделили на контакты и оплату",
  targets: [contact, pay],
  scenarios: { edit: { frame: contact, id: "update" }, coupon: null },
};
const migrations = migrationsSchema.parse({
  version: 1,
  previous: "a".repeat(64),
  states: { [source]: change },
});
const states = (entries: Record<string, string>) =>
  catalogStates(
    assembleCatalog(
      [
        {
          group: "screens/checkout",
          section: "screens",
          title: "Оформление",
          description: "",
          order: 0,
          states: entries,
        },
      ],
      [{ id: "screens", title: "Экраны", items: [] }],
    ).sections,
  );
const previous = {
  revision: migrations.previous,
  states: states({ form: "Форма" }),
  scenarioIdsByFrame: { [source]: ["edit", "coupon"] },
};
const current = {
  revision: "b".repeat(64),
  states: states({ contact: "Контакты", payment: "Оплата" }),
  scenarioIdsByFrame: { [contact]: ["update"] },
  migrations,
};

test("перенос HTML сохраняет ключ публикации и точный прежний файл для сравнения", () => {
  function prototype(file: string) {
    const catalog = withPublication(
      { sections: [{ id: "prototypes", title: "Прототипы", items: [] }] },
      {
        catalog: [],
        artifacts: {
          cart: {
            entry: file,
            files: [],
            title: "Корзина",
            states: { empty: file },
          },
        },
      },
      true,
    );
    return catalogStates(catalog.sections);
  }
  const a = prototype("v1/empty.html");
  const b = prototype("v2/start.html");
  assert.equal(stableStateId(a[0]!), "published/cart/empty");
  assert.equal(stableStateId(b[0]!), stableStateId(a[0]!));
  const result = stateChanges(
    { revision: current.revision, states: b },
    { revision: previous.revision, states: a },
  );
  assert.deepEqual(result.removed, []);
  assert.equal(result.previousIds.get(b[0]!.file), a[0]!.file);
});

test("явный переход действует только между указанными ревизиями и требует решения по каждому сценарию", () => {
  validateMigrations(migrations, current.states, current.scenarioIdsByFrame);
  const accepted = stateChanges(current, previous);
  assert.deepEqual(accepted.removed, []);
  assert.deepEqual(accepted.issues, []);
  assert.deepEqual(accepted.retired, { [source]: change });
  assert.equal(accepted.previousIds.get(contact), source);
  assert.equal(accepted.previousIds.get(pay), source);
  const different = stateChanges(current, {
    ...previous,
    revision: "c".repeat(64),
  });
  assert.deepEqual(different.removed, [source]);
  assert.deepEqual(different.retired, {});
  const missing = stateChanges(current, {
    ...previous,
    scenarioIdsByFrame: { [source]: ["edit", "coupon", "error"] },
  });
  assert.match(missing.issues.join(" "), /form\/error/u);
  const removal = stateChanges(
    {
      ...current,
      migrations: {
        ...migrations,
        states: {
          [source]: {
            reason: "Форма выведена из эксплуатации",
            targets: [],
            scenarios: { edit: null, coupon: null },
          },
        },
      },
    },
    previous,
  );
  assert.deepEqual(removal.removed, []);
  assert.deepEqual(removal.issues, []);
  assert.equal(removal.previousIds.size, 0);
  assert.throws(
    () => validateMigrations(migrations, previous.states, {}),
    /ещё опубликовано/u,
  );
  assert.throws(
    () => validateMigrations(migrations, [], {}),
    /Не опубликовано новое/u,
  );
  assert.throws(
    () => validateMigrations(migrations, current.states, {}),
    /Не найден сценарий/u,
  );
});

test("поиск потребителей показывает живые ссылки с номером строки и пропускает архивную", (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "design-consumers-")));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  function write(file: string, value: string) {
    const path = join(root, "applications/shop", file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, value);
  }
  write("design/migrations.json", JSON.stringify(migrations));
  assert.deepEqual(readMigrations(root, "shop"), migrations);
  write(
    "app/routes.ts",
    '// "' + source + '"\nexport const current = "' + source + '";',
  );
  write("opendesign/publish.json", JSON.stringify({ frames: [source] }));
  const artifact = "prototypes/cart/page.html";
  write(
    "opendesign/" + artifact,
    [
      '<a href="/rev/' +
        previous.revision +
        "/index.html#frame=" +
        source +
        '">Архив</a>',
      '<a href="#frame=' + encodeURIComponent(source) + '">Оформить</a>',
    ].join("\n"),
  );
  assert.deepEqual(stateConsumers(root, "shop", [source], [artifact]), [
    source + " ← applications/shop/app/routes.ts:2",
    source + " ← applications/shop/opendesign/prototypes/cart/page.html:2",
    source + " ← applications/shop/opendesign/publish.json:1",
  ]);
});

test("после разделения тред и метка остаются только у исходного экрана в старой ревизии", () => {
  const root = new URL("https://example.test/team/");
  const hash =
    "#frame=" + source + "&thread=discussion&fixture=f1&element=pay&report=x";
  const view = stateHistory(migrations, source, current.states, root, hash)!;
  const archive = new URL(view.original);
  assert.equal(
    archive.pathname,
    "/team/rev/" + previous.revision + "/index.html",
  );
  const previousQuery = new URLSearchParams(archive.hash.slice(1));
  assert.equal(previousQuery.get("thread"), "discussion");
  assert.equal(previousQuery.get("frame"), source);
  assert.equal(previousQuery.get("element"), "pay");
  assert.equal(previousQuery.has("report"), false);
  assert.deepEqual(
    view.targets.map((target) => target.href),
    [
      "#frame=" + encodeURIComponent(contact),
      "#frame=" + encodeURIComponent(pay),
    ],
  );
  assert.equal(
    stateHistory(migrations, "screens/other/form", current.states, root, hash),
    undefined,
  );
});
