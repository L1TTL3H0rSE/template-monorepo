import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cpSync, existsSync, globSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { BrowserType } from "playwright";
import { command, ready } from "./runtime.mts";

// Только для временной копии шаблона, после её инициализации.
export function addOrdersService(dir: string) {
  const original = join(dir, "backend/gotemplate");
  const orders = join(dir, "backend/goorders");
  assert.ok(!existsSync(orders), "Проверочный каталог backend/goorders уже занят");
  cpSync(original, orders, { recursive: true, filter: path => ![".env", ".cache", "bin"].includes(basename(path)) });
  for (const file of ["go.mod", ".env.example", ...globSync("**/*.go", { cwd: orders })]) {
    const path = join(orders, file);
    writeFileSync(path, readFileSync(path, "utf8").replaceAll("gotemplate", "goorders"));
  }
  writeFileSync(join(orders, "migrations/900001_orders_check.up.sql"), "CREATE TABLE order_marker (id uuid PRIMARY KEY);\n");
  writeFileSync(join(orders, "migrations/900001_orders_check.down.sql"), "DROP TABLE order_marker;\n");
}

export async function verifyServices(dir: string, log: string, signal: AbortSignal, chromium?: BrowserType) {
  const project = `orders-check-${randomUUID()}`;
  const args = ["compose", "-p", project, "-f", "docker-compose.yml", "-f", "scripts/e2e/compose.orders.yml", "--parallel", "4"];
  const compose = (...sub: string[]) => command("docker", [...args, ...sub], { cwd: dir, signal, log: sub[0] === "up" ? log : undefined });
  const sql = (db: string, query: string) => compose("exec", "-T", "postgres", "psql", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", db, "-Atc", query);
  async function origin(service: string, port: string) {
    const endpoint = await compose("port", service, port);
    assert.match(endpoint, /^127\.0\.0\.1:\d+$/);
    return "http://" + endpoint;
  }
  const headers = { "Content-Type": "application/json", "X-User-ID": randomUUID() };
  const name = `Orders ${randomUUID()}`;
  try {
    await compose("up", "-d", "--wait", "postgres");
    await compose("exec", "-T", "postgres", "createdb", "-U", "postgres", "goorders");
    await compose("up", "-d", "--build", "gotemplate", "goorders", ...(chromium ? ["local-gateway"] : []));
    const reference = await origin("gotemplate", "8080");
    const orders = await origin("goorders", "8081");
    const fetchLocal = (url: string, options?: RequestInit) => fetch(url, { ...options, signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) });
    for (const [service, url] of [["gotemplate", reference], ["goorders", orders]] as const) {
      await ready(url + "/health", undefined, signal);
      const response = await fetchLocal(url + "/health");
      assert.equal(response.status, 200);
      assert.equal((await response.json()).data.service, service);
    }
    assert.equal(await sql("goorders", "SELECT version, dirty FROM schema_migrations"), "900001|f");
    assert.equal(await sql("goorders", "SELECT to_regclass('public.order_marker') IS NOT NULL"), "t");
    assert.equal(await sql("gotemplate", "SELECT to_regclass('public.order_marker') IS NULL"), "t");
    const response = await fetchLocal(orders + "/api/v1/example", {method: "POST", headers, body: JSON.stringify({name})});
    assert.equal(response.status, 201);
    const { id } = (await response.json()).data;
    assert.match(id, /^[\da-f-]{36}$/);
    const read = await fetchLocal(orders + "/api/v1/example/" + id, {headers});
    assert.equal(read.status, 200);
    assert.equal((await read.json()).data.name, name);
    assert.equal((await fetchLocal(reference + "/api/v1/example/" + id, {headers})).status, 404);
    if (chromium) {
      const url = await origin("local-gateway", "8080");
      await ready(url + "/characters", undefined, signal);
      const browser = await chromium.launch({ headless: true });
      try {
        const page = await browser.newPage();
        const character = "UI " + randomUUID();
        await page.goto(url + "/characters");
        await page.getByRole("heading", { name, exact: true }).waitFor();
        await page.getByRole("button", { name: "Создать", exact: true }).click();
        const dialog = page.getByRole("dialog");
        await dialog.getByRole("textbox", { name: "Имя", exact: true }).fill(character);
        const created = page.waitForResponse(res => res.url() === url + "/api/v1/example" && res.request().method() === "POST");
        await dialog.getByRole("button", { name: "Создать", exact: true }).click();
        assert.equal((await created).status(), 201);
        await page.reload();
        await page.getByRole("heading", { name: character, exact: true }).waitFor();
        assert.equal(await sql("goorders", `SELECT count(*) FROM example WHERE name = '${character}'`), "1");
        assert.equal(await sql("gotemplate", `SELECT count(*) FROM example WHERE name = '${character}'`), "0");
      } finally { await browser.close(); }
    }
    return { services: ["gotemplate", "goorders"], migration: 900001, browser: Boolean(chromium) };
  } finally {
    await command("docker", [...args, "down", "--volumes", "--remove-orphans", "--rmi", "local"], {cwd: dir, timeout: 120_000, log});
  }
}
