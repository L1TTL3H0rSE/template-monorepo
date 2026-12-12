import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

import { designAppFixture } from "../../../scripts/fixtures/design-app.mts";
import { changeToken } from "../src/authoring/token-source.mts";
import { tokenOperation } from "../src/authoring/token.mts";
import { tokenCss, tokenValues } from "../src/token-values.mts";

const source = [
  "{",
  '  "colors": {"brand": {',
  '    "primary": {"$value": {"colorSpace":"srgb","components":[1,0,0]}},',
  '    "link": {"$value":"{colors.brand.primary}"},',
  '    "action": {"$value":"{colors.brand.link}"},',
  '    "channels": {"$value":{"colorSpace":"srgb","components":[0,0,1]},"$extensions":{"com.starter.css":"rgb-components"}}',
  "  }},",
  '  "spacing": {',
  '    "01": {"$value":{"value":0.5,"unit":"rem"}},',
  '    "02": {"$value":"{spacing.01}"},',
  '    "10": {"$value":{"value":10,"unit":"px"}}',
  "  },",
  '  "breakpoints":{"tablet":{"$value":{"value":767,"unit":"px"}},"tablet_large":{"$value":{"value":1023,"unit":"px"}}}',
  "}",
  "",
].join("\r\n");
const theme = { axis: "theme", id: "ocean" } as const;
const density = { axis: "density", id: "compact" } as const;

test("Алиасы цвета и отступа учитывают вариант и сохраняют порядок исходных групп", () => {
  const values = tokenValues(JSON.parse(source));
  assert.equal(
    values.base.find((v) => v.name === "channels")?.css,
    "0, 0, 255",
  );
  const edited = changeToken(source, {
    name: "primary",
    value: "#1d0676a1",
    variant: theme,
  });
  assert.equal(edited.previous.at(-1)?.value, "#ff0000");
  assert.deepEqual(edited.affected, ["primary", "link", "action"]);
  assert.ok(edited.updated.every((v) => v.value === "#1d0676a1"));
  assert.equal(edited.updated.at(-1)?.css, "var(--link)");
  assert.ok(edited.edited.startsWith(source.slice(0, -6)));
  const compact = changeToken(edited.edited, {
    variant: density,
    name: "spacing-02",
    value: "--spacing-10",
  });
  const result = tokenValues(JSON.parse(compact.edited));
  assert.match(
    tokenCss(result, "theme"),
    /data-theme="ocean"[\s\S]+--primary: #1d0676a1;/u,
  );
  assert.match(
    tokenCss(result, "density"),
    /data-density="compact"[\s\S]+--spacing-02: var\(--spacing-10\);/u,
  );
  const reset = changeToken(compact.edited, {
    variant: density,
    name: "spacing-02",
    value: "inherit",
  });
  assert.equal(reset.updated[0]?.value, "0.5rem");
  assert.doesNotMatch(
    tokenCss(tokenValues(JSON.parse(reset.edited)), "density"),
    /compact/u,
  );
  assert.match(reset.edited, /"01": [^\n]+\r\n {4}"02": [^\n]+\r\n {4}"10": /u);
});

test("Отказ для прямых и косвенных циклов, несуществующих токенов, CSS и другой оси", () => {
  assert.throws(
    () => changeToken(source, { name: "primary", value: "--action" }),
    /Цикл.+primary.+action.+link.+primary/u,
  );
  assert.throws(
    () =>
      changeToken(source, {
        name: "primary",
        value: "--primary",
        variant: theme,
      }),
    /Цикл/u,
  );
  const other = changeToken(source, {
    name: "spacing-01",
    value: "--spacing-10",
    variant: density,
  });
  assert.throws(
    () =>
      changeToken(other.edited, { name: "spacing-10", value: "--spacing-02" }),
    /Цикл/u,
  );
  assert.throws(
    () => changeToken(source, { name: "primary", value: "--unknown" }),
    /того же типа/u,
  );
  assert.throws(
    () => changeToken(source, { name: "primary", value: "--spacing-01" }),
    /того же типа/u,
  );
  assert.throws(
    () =>
      changeToken(source, { name: "spacing-01", value: "4px", variant: theme }),
    /плотность/u,
  );
  assert.throws(
    () => changeToken(source, { name: "primary", value: "inherit" }),
    /базовый токен/u,
  );
  assert.throws(
    () => changeToken(source, { name: "primary", value: "#FFFFFF;url(evil)" }),
    /формате/u,
  );
  assert.throws(
    () => changeToken(source, { name: "channels", value: "#00000001" }),
    /sRGB/u,
  );
  assert.throws(
    () => changeToken(source, { name: "spacing-01", value: "-1rem" }),
    /отступ/u,
  );
  assert.throws(
    () =>
      tokenValues(JSON.parse(source.replace("{spacing.01}", "{spacing.99}"))),
    /ссылка/u,
  );
});

test("Общая запись требует явное подтверждение и отклоняет изменения в другом приложении", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "opendesign-token-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  const path = "packages/components/src/design-tokens.json";
  const billing = "applications/billing/screens/Order.vue";
  const html = "applications/web/opendesign/prototypes/orders/index.html";
  const vue = "applications/web/screens/Order.vue";
  const css = "<style>.order { color: var(--action); }</style>";
  for (const app of ["web", "billing"]) {
    designAppFixture(root, app);
    write(
      "applications/" + app + "/opendesign/publish.json",
      '{"catalog":[],"frames":[],"artifacts":{}}',
    );
    write(
      "applications/" + app + "/design/frames/Order.frames.ts",
      'export default { group:"screens/orders",section:"screens",title:"Заказы",source:"../../screens/Order.vue",states:{default:{title:"Список"}},artifacts:{default:"prototypes/orders/index.html"} };',
    );
    write(
      "applications/" + app + "/screens/Order.vue",
      "<template>Vue</template>" + css,
    );
    write(
      "applications/" + app + "/opendesign/prototypes/orders/index.html",
      "<div>HTML</div>" + css,
    );
  }
  write("packages/components/package.json", '{"name":"@fixture/ui"}');
  write(path, source);
  const input = { name: "primary", value: "#080110", variant: theme };
  const preview = await tokenOperation(root, "web", {
    operation: "prepare",
    ...input,
  });
  assert.equal(preview.operation, "prepare");
  assert.deepEqual(preview.impact.applications, ["billing", "web"]);
  assert.ok(preview.impact.direct.includes(vue));
  assert.ok(preview.impact.direct.includes(html));
  assert.ok(preview.impact.direct.includes(billing));
  assert.ok(preview.impact.html.includes("screens/orders/default"));
  assert.ok(preview.impact.vue.includes("screens/orders/default"));
  assert.match(preview.diff, /com.starter.variants/u);
  const apply = {
    operation: "write",
    ...input,
    expected: preview.expected,
    shared: true,
  };
  await assert.rejects(
    tokenOperation(root, "web", { ...apply, shared: false }),
  );
  await assert.rejects(tokenOperation(root, "billing", apply), /изменились/u);
  write(billing, "<template>Billing</template>" + css);
  await assert.rejects(tokenOperation(root, "web", apply), /изменились/u);
  assert.equal(readFileSync(join(root, path), "utf8"), source);
  const refreshed = await tokenOperation(root, "web", {
    operation: "prepare",
    ...input,
  });
  assert.equal(refreshed.operation, "prepare");
  const result = await tokenOperation(root, "web", {
    ...apply,
    expected: refreshed.expected,
  });
  assert.equal(result.operation, "write");
  const read = await tokenOperation(root, "billing", { operation: "list" });
  assert.equal(read.operation, "list");
  assert.equal(
    read.values.variants[0]?.tokens.find((token) => token.name === "action")
      ?.value,
    "#080110",
  );
  await assert.rejects(tokenOperation(root, "web", apply));
});
