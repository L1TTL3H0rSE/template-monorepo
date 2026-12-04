import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Page } from "playwright";

export async function checkOrders(page: Page, workspace: string) {
  const frontend = await mkdtemp(join(tmpdir(), "opendesign-orders-"));
  function cli(command: string, ...args: string[]) {
    execFileSync(
      process.execPath,
      [
        join(workspace, "packages/design-catalog/src/cli", command + ".mts"),
        ...args,
      ],
      { cwd: frontend },
    );
  }
  try {
    const project = join(frontend, "opendesign");
    await mkdir(join(project, "prototypes"), { recursive: true });
    await mkdir(join(project, "design-system"));
    for (const resource of [
      "DESIGN.md",
      "tokens.css",
      "components.html",
      "catalog.json",
    ]) {
      await copyFile(
        join(workspace, "opendesign/design-system", resource),
        join(project, "design-system", resource),
      );
    }
    await writeFile(
      join(frontend, "design.config.json"),
      JSON.stringify({
        project: "opendesign",
        env: "applications/web/.env",
        catalog: join(workspace, "applications/web/design/catalog.ts"),
      }),
    );
    await writeFile(
      join(project, "publish.json"),
      '{"catalog":[],"artifacts":{}}\n',
    );
    cli("new", "orders", "--title", "Заказы");

    const orders = join(project, "prototypes/orders");
    for (const version of ["v1", "v2"]) {
      await mkdir(join(orders, version));
    }
    const header =
      '<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Заказы</title><link rel="stylesheet" href="../../../design-system/tokens.css"></head><body><main class="container"><h1>Заказы</h1>';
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
    await mkdir(join(project, "opendesign-build"));
    const publish = pathToFileURL(
      join(workspace, "packages/design-catalog/src/cli/publish.mts"),
    ).href;
    const selected = execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        'const { publishDesign } = await import(process.argv[1]); console.log(publishDesign(process.cwd(), ["orders", "v2/index.html", "--title", "Заказы"]));',
        publish,
      ],
      { cwd: frontend, encoding: "utf8" },
    ).trim();
    assert.equal(selected, "prototypes/orders/v2/index.html");
    cli("export", "orders");
    const output = join(frontend, "dist/design-artifacts/orders");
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
  } finally {
    await rm(frontend, { recursive: true, force: true });
  }
}
