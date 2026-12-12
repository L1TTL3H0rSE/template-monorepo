import assert from "node:assert/strict";
import test from "node:test";

import { chromium } from "playwright";

import { requestDesignAudit } from "../src/auditRequest.ts";
import { captureContextOptions, installProfile } from "../src/capture.mts";
import { checkedProfiles } from "../src/profiles.ts";

const url = process.env.OPENDESIGN_BROWSER_URL;
test(
  "профиль действует в документе, во вложенном приложении и после перезагрузки",
  { skip: !url },
  async (t) => {
    const [profile] = checkedProfiles([
      {
        id: "reader",
        label: "Чтение",
        locale: "ar-EG",
        direction: "rtl",
        deviceScaleFactor: 2,
        timezoneId: "Europe/Moscow",
        theme: "ocean",
        density: "compact",
        textScale: 1.25,
        colorScheme: "dark",
        reducedMotion: "reduce",
      },
    ]);
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const context = await browser.newContext(
      captureContextOptions({ width: 428, height: 840 }, profile),
    );
    await installProfile(context, profile);
    const page = await context.newPage();
    await page.route("https://profile.test/**", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: route.request().url().endsWith("/child")
          ? '<html lang="ru"><body>Содержимое</body></html>'
          : '<html lang="ru"><iframe src="/child"></iframe></html>',
      }),
    );
    await page.goto("https://profile.test/");
    for (const reload of [false, true]) {
      if (reload) {
        await page.reload();
      }
      assert.equal(page.frames().length, 2);
      for (const frame of page.frames()) {
        assert.deepEqual(
          await frame.evaluate(() => {
            const root = document.documentElement;
            return [
              root.lang,
              root.dir,
              root.dataset.theme,
              root.dataset.density,
              root.dataset.designProfile,
              getComputedStyle(root).fontSize,
              navigator.language,
              devicePixelRatio,
              Intl.DateTimeFormat().resolvedOptions().timeZone,
              matchMedia("(prefers-reduced-motion: reduce)").matches,
              matchMedia("(prefers-color-scheme: dark)").matches,
            ];
          }),
          [
            "ar-EG",
            "rtl",
            "ocean",
            "compact",
            "reader",
            "20px",
            "ar-EG",
            2,
            "Europe/Moscow",
            true,
            true,
          ],
        );
      }
    }
  },
);

test(
  "выбор профиля восстанавливается из адреса и переходит в обе стороны сравнения и проверку",
  { skip: !url },
  async (t) => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({
      viewport: { width: 1365, height: 870 },
    });
    page.setDefaultTimeout(20000);
    const id = "components/button/primary";
    const open = (profile: string) =>
      page.goto(url + "#frame=" + id + "&compare=1&profile=" + profile);
    await open("no-such-profile");
    await page
      .getByText("В проекте нет такого профиля.", { exact: true })
      .waitFor();
    await assert.rejects(
      requestDesignAudit(url!, { id, side: "vue", profile: "no-such-profile" }),
      /Профиль недоступен/u,
    );
    if ((process.env.DESIGN_APP ?? "web") !== "web") {
      return;
    }
    await page
      .getByRole("combobox", { name: "Условия", exact: true })
      .selectOption("reading");
    const pair = page.locator(".preview__comparison iframe");
    for (const condition of ["reading", "reading", "workspace", ""]) {
      if (condition === "workspace" || !condition) {
        await page
          .getByRole("combobox", { name: "Условия", exact: true })
          .selectOption(condition);
      }
      await page.waitForFunction(
        (p) =>
          (new URLSearchParams(location.hash.slice(1)).get("profile") ?? "") ===
          p,
        condition,
      );
      await page.reload();
      await pair.nth(1).waitFor();
      for (const frame of [pair.first(), pair.last()]) {
        const root = frame
          .contentFrame()
          .locator(
            condition
              ? 'html[data-design-profile="' + condition + '"]'
              : "html:not([data-design-profile])",
          );
        await root.waitFor();
        const state = await root.evaluate((node) => [
          node.ownerDocument.defaultView?.innerWidth,
          node.getAttribute("data-theme"),
          getComputedStyle(node).fontSize,
        ]);
        if (condition === "reading") {
          assert.deepEqual(state, [390, null, "20px"]);
        } else {
          assert.deepEqual(state, [1280, condition ? "ocean" : null, "16px"]);
        }
      }
    }
    await page.goto(
      url + "#frame=screens/characters/list&profile=reading&compare=1",
    );
    await page.getByRole("button", { name: "Доска", exact: true }).click();
    const cards = page.locator(".board__grid > li iframe");
    await cards.nth(1).waitFor();
    assert.equal(
      await cards.first().getAttribute("sandbox"),
      "allow-scripts allow-forms",
    );
    for (const item of [cards.first(), cards.nth(1)]) {
      const doc = item
        .contentFrame()
        .locator('html[data-design-profile="reading"]');
      await doc.locator("h1").first().waitFor();
      assert.deepEqual(
        await doc.evaluate((el) => [
          getComputedStyle(el).fontSize,
          el.scrollWidth,
          el.clientWidth,
        ]),
        ["20px", 390, 390],
      );
    }
    assert.equal(await page.locator(".appearance-warning").count(), 0);
    for (const side of ["html", "vue"] as const) {
      const audit = await requestDesignAudit(url!, {
        id,
        side,
        profile: "reading",
      });
      assert.equal(audit.profile, "reading");
      assert.equal(audit.device, "mobile");
      assert.deepEqual(audit.violations, []);
    }
  },
);
