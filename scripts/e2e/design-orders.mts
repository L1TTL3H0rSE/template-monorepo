import assert from "node:assert/strict";
import {
  mkdir,
  readFile,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Page } from "playwright";

export async function checkOrders(
  page: Page,
  workspace: string,
  app: string,
  title: string,
  front: (args: string[], step: string) => Promise<string>,
) {
  const project = join(workspace, "applications", app, "opendesign");
  await front(["design:new", "--app", app, "orders", "--title", title], `${app}-orders-new`);
  const orders = join(project, "prototypes/orders");
  for (const version of ["v1", "v2"]) {
    await mkdir(join(orders, version));
  }
  const header =
    `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><link rel="stylesheet" href="../../../design-system/tokens.css"></head><body><!-- page-content --><main class="container"><h1>${title}</h1>`;
  await writeFile(
    join(orders, "v1/index.html"),
    header +
      '<button class="button" type="button" color="primary" id="filter"><span class="button__label">Только ожидающие</span></button><ul><li>№ 101 · В очереди</li><li id="received">№ 102 · Доставлено</li></ul></main><script src="filter.js"></script></body></html>',
  );
  await writeFile(
    join(orders, "v1/filter.js"),
    'document.querySelector("#filter").onclick = () => { document.querySelector("#received").hidden = true; };\n',
  );
  await writeFile(
    join(orders, "v2/index.html"),
    header +
      '<article class="card" variant="outlined" padding="regular"><div class="card__body"><h2>Заказ № 101</h2><span class="badge" tone="warning" subtle>В очереди</span><details><summary>Подробнее о заказе</summary><p>Доставка на Центральную, 20</p></details></div></article></main></body></html>',
  );

  await page.goto(pathToFileURL(join(orders, "v1/index.html")).href);
  await page.getByText("№ 102 · Доставлено").waitFor();
  await page.getByRole("button", { name: "Только ожидающие" }).click();
  await page.getByText("№ 102 · Доставлено").waitFor({ state: "hidden" });
  await page.getByText("№ 101 · В очереди").waitFor();

  await writeFile(
    join(orders, "DECISION.md"),
    `## Задача
Посмотреть статус и детали заказа.
## Варианты
v1/index.html — список с фильтром.
v2/index.html — карточка с деталями.
## Выбранный вариант
v2/index.html
## Причина выбора
Адрес открывается рядом со статусом заказа.
## Версия
v2
## Открытые вопросы
Нет.
`,
  );
  await front(
    ["design:publish", "--app", app, "orders", "v2/index.html", "--title", title],
    `${app}-orders-publish`,
  );
  await front(["design:export", "--app", app, "orders"], `${app}-orders-export`);
  const output = join(workspace, "dist/design-artifacts", app, "orders");
  await assert.rejects(
    readFile(join(output, "prototypes/orders/v1/filter.js")),
    { code: "ENOENT" },
  );
  await assert.rejects(
    readFile(join(output, "prototypes/orders/v1/index.html")),
    { code: "ENOENT" },
  );
  await page.goto(
    pathToFileURL(join(output, "prototypes/orders/v2/index.html")).href,
  );
  await page.getByRole("heading", { name: title, exact: true }).waitFor();
  const address = page.getByText("Доставка на Центральную, 20");
  assert.equal(await address.isVisible(), false);
  await page.getByText("Подробнее о заказе").click();
  await address.waitFor();
  assert.ok(
    await page
      .locator("body")
      .evaluate((el) =>
        getComputedStyle(el).getPropertyValue("--primary-main-color").trim(),
      ),
  );
  return readFile(join(output, "prototypes/orders/v2/index.html"), "utf8");
}
