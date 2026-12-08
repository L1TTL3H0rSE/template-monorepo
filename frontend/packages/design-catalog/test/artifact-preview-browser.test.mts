import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { chromium } from "playwright";

import {
  isIsolatedArtifactDocument,
  serveArtifactPreviews,
} from "../src/artifact-preview-server.mts";
import { isolatedArtifactHref } from "../src/artifact-preview.ts";
import type { CatalogSection, DesignPublication } from "../src/model.ts";

test("Изолированный HTML сохраняет DOM вложенного документа и закрывает доступ к Nuxt", async (t) => {
  const project = mkdtempSync(join(tmpdir(), "opendesign-artifact-"));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const entry = "prototypes/example/index.html";
  const child = "prototypes/example/child.html";
  const unlisted = "prototypes/example/unlisted.txt";
  const draft = "prototypes/example/draft.txt";
  const data = "prototypes/example/data.json";
  mkdirSync(join(project, "prototypes/example"), { recursive: true });

  const received: string[] = [];
  let previewUrl = "";
  const app = createServer((req, res) => {
    received.push(req.url ?? "");
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Set-Cookie", "session=parent; Path=/");
    res.end(
      `<!doctype html><script>localStorage.setItem("session", "parent");</script><iframe credentialless sandbox="allow-scripts allow-same-origin" src="${previewUrl}"></iframe>`,
    );
  });
  await new Promise<void>((ready) => app.listen(0, "127.0.0.1", ready));
  t.after(() => app.close());
  const address = "http://127.0.0.1:" + (app.address() as AddressInfo).port;

  writeFileSync(join(project, child), "<p>Документ вложен</p>");
  writeFileSync(join(project, unlisted), "Не перечислен в цели");
  writeFileSync(join(project, draft), "Не опубликован");
  writeFileSync(join(project, data), '{"text":"Есть локальные данные"}');
  writeFileSync(
    join(project, entry),
    `
    <!doctype html>
    <iframe title="Вложенный документ" src="./child.html"></iframe>
    <button>Проверить связанные документы</button>
    <output></output>
    <script>
      document.querySelector("button").onclick = async () => {
        let parentDenied = false;
        try { top.localStorage.getItem("session"); } catch { parentDenied = true; }
        let networkDenied = false;
        try { await fetch("${address}/api"); } catch { networkDenied = true; }
        const externalFrame = document.createElement("iframe");
        externalFrame.src = "${address}/nested";
        document.body.append(externalFrame);
        const inner = document.querySelector("iframe").contentDocument.querySelector("p");
        inner.textContent = "DOM доступен";
        const payload = await (await fetch("./data.json")).json();
        const paths = ["/api", "./unlisted.txt", "./draft.txt"];
        const status = await Promise.all(paths.map(async (path) => (await fetch(path)).status));
        document.querySelector("output").value = JSON.stringify({
          parentDenied, networkDenied, cookies: document.cookie,
          storage: localStorage.getItem("session"), hash: location.hash,
          query: new URLSearchParams(location.search).get("state"),
          payload, status,
        });
      };
    </script>
  `,
  );
  const catalog: { sections: CatalogSection[] } = {
    sections: [
      {
        id: "prototypes",
        title: "Прототипы",
        items: [
          {
            id: "example",
            title: "Проверка",
            description: "",
            width: 800,
            height: 600,
            controls: [],
            frames: { default: entry },
            artifactTargets: {
              default: [
                {
                  id: "example",
                  label: "Проверка",
                  entry,
                  resources: [child, draft, data],
                },
              ],
            },
          },
        ],
      },
    ],
  };
  const publication: DesignPublication = {
    catalog: [],
    artifacts: {
      example: {
        entry: "index.html",
        files: ["child.html", "unlisted.txt", "data.json"],
      },
    },
  };
  assert.ok(isIsolatedArtifactDocument(catalog, entry));
  assert.ok(isIsolatedArtifactDocument(catalog, child));
  assert.ok(
    !isIsolatedArtifactDocument(catalog, "prototypes/legacy/index.html"),
  );
  const isolated = await serveArtifactPreviews(
    project,
    () => catalog,
    () => publication,
  );
  t.after(() => isolated.close());
  previewUrl = isolatedArtifactHref(
    isolated.origin,
    entry + "?state=initial#anchor",
  );

  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(10_000);
  await page.goto(address);
  const preview = page
    .frameLocator("iframe[credentialless]")
    .frameLocator('iframe[title="HTML"]');
  const document = preview.frameLocator('iframe[title="Вложенный документ"]');
  await document.getByText("Документ вложен", { exact: true }).waitFor();
  await preview.getByRole("button").click();
  await document.getByText("DOM доступен", { exact: true }).waitFor();
  const output = preview.locator("output").filter({ hasText: "parentDenied" });
  assert.deepEqual(JSON.parse(await output.innerText()), {
    parentDenied: true,
    networkDenied: true,
    cookies: "",
    storage: null,
    hash: "#anchor",
    query: "initial",
    payload: { text: "Есть локальные данные" },
    status: [404, 404, 404],
  });
  assert.equal(
    await page.evaluate(() => localStorage.getItem("session")),
    "parent",
  );
  assert.match(
    await page.evaluate(() => window.document.cookie),
    /session=parent/u,
  );
  assert.ok(
    received.every((request) => request === "/" || request === "/favicon.ico"),
    received.join(", "),
  );
});
