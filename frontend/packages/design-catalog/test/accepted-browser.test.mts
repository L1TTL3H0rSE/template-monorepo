import assert from "node:assert/strict";
import test from "node:test";

import { chromium } from "playwright";

const url = process.env.OPENDESIGN_BROWSER_URL;
const frame = "components/button/primary";
const [current, first, second, report, key] = ["a", "b", "c", "d", "e"].map(
  (letter) => letter.repeat(64),
);

test(
  "витрина показывает принятый макет и принимает новую версию только после просмотра разницы",
  { skip: !url },
  async (t) => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({
      viewport: { width: 1440, height: 1000 },
    });
    let states: object[] = [];
    const requests: Record<string, unknown>[] = [];
    await page.route("**/accepted.json", (route) =>
      route.fulfill({ json: states }),
    );
    await page.route("**/__design_draft*", async (route) => {
      const { kind, operation, input, expected } = route
        .request()
        .postDataJSON();
      assert.equal(kind, "review");
      if (operation === "list") {
        await route.fulfill({ json: { reports: [{ id: report, date: 0 }] } });
        return;
      }
      if (operation === "open") {
        await route.fulfill({
          json: {
            revision: current,
            intent: "repair",
            stale: false,
            groups: [],
            issues: [],
            rows: [
              {
                key,
                frame,
                title: "Кнопка",
                status: "Эталон изменён",
                device: "390x844",
                design: "changed",
                implementation: "changed",
                visual: "different",
                changes: [],
                failures: [],
                check: { frame, device: "390x844" },
                accepted: {
                  revision: second,
                  previous: first,
                  date: "2026-12-25",
                  owner: "Дизайн",
                },
              },
            ],
          },
        });
        return;
      }
      requests.push({ operation, input, expected });
      if (expected) {
        states = [
          { frame, device: "390x844", revision: current, date: "2026-12-26" },
        ];
      }
      await route.fulfill({
        json: { expected: first, scope: [{ frame }], files: [], diff: "+ы" },
      });
    });

    await page.goto(url + "#frame=" + frame + "&device=mobile");
    const caption = page.locator(".preview__caption");
    await caption.getByText("Ожидает принятия").waitFor();
    await page.getByRole("button", { name: "Покрытие" }).click();
    const coverage = page.getByRole("dialog");
    await coverage
      .getByLabel("Пробелы в покрытии")
      .selectOption({ label: "Ожидают принятия" });
    const awaiting = await coverage.locator("tbody tr").allInnerTexts();
    assert.ok(awaiting.length);
    assert.ok(awaiting.every((text) => text.includes("Ожидает принятия")));

    await coverage.getByText("Отчёты и решения").click();
    await coverage
      .getByText("Принятый макет " + second!.slice(0, 10))
      .waitFor();
    await coverage.getByLabel("Автор").fill("Дизайн");
    await coverage.getByLabel("Обоснование").fill("Новый радиус");
    const decision = coverage.locator("form select");
    await decision.selectOption({ label: "Вернуть прежний макет" });
    await coverage.getByText(first!.slice(0, 10)).waitFor();
    await decision.selectOption({ label: "Принять версию макета" });
    await coverage.getByRole("button", { name: "Проверить изменения" }).click();
    await coverage.getByRole("button", { name: "Записать решение" }).click();
    await coverage.getByText("Принятый макет обновлён").waitFor();
    const input = {
      operation: "accept",
      report,
      frame,
      device: "390x844",
      owner: "Дизайн",
      reason: "Новый радиус",
    };
    assert.deepEqual(requests, [
      { operation: "acceptance", input, expected: undefined },
      { operation: "acceptance", input, expected: first },
    ]);
    // Настоящую запись замечает наблюдатель, здесь её заменяет перезагрузка.
    await page.reload();
    await caption.getByText("Макет принят 2026-12-26").waitFor();
  },
);
