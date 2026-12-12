import type { DesignScenario } from "@starter/design-catalog/model";
import { createRegistry } from "@starter/design-catalog/registry";
import type { runScenario } from "@starter/design-catalog/scenario";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";
import { h, nextTick, ref } from "vue";

import "../src/assets/scss/global.scss";
import modal from "../design/frames/Modal.frames";
import table from "../design/frames/ModalTable.frames";
import Modal from "../src/components/Modal.vue";

declare module "vitest/browser" {
  interface BrowserCommands {
    replayScenario(scenario: DesignScenario): ReturnType<typeof runScenario>;
  }
}
enableAutoUnmount(afterEach);

const registry = createRegistry(
  { modal, table },
  {
    modal: async () =>
      (await import("../design/frames/Modal.frame.vue")).default,
    table: async () =>
      (await import("../design/frames/ModalTable.frame.vue")).default,
  },
  { modal: { default: "modal" }, table: { table: "table" } },
);

function mountFrame(state: string) {
  const entry = registry.frames.get("components/modal/" + state)!;
  const scenario = entry.descriptor.scenarios![state]![0]!;
  mount(
    { render: () => h(entry.component, { state, fixture: scenario.fixture }) },
    {
      attachTo: document.body,
    },
  );
  return scenario;
}

function mountDialogs() {
  const formOpen = ref(false);
  const confirmOpen = ref(false);
  const showForm = ref(true);
  const showClosedDialog = ref(false);

  mount(
    {
      setup: () => () =>
        h("div", [
          h(
            "button",
            { onClick: () => (formOpen.value = true) },
            "Открыть форму",
          ),
          h(
            Modal,
            {
              title: "Сохранить изменения",
              open: confirmOpen.value,
              "onUpdate:open": (open) => (confirmOpen.value = open),
            },
            () => h("button", { type: "button" }, "Подтвердить"),
          ),
          showForm.value &&
            h(
              Modal,
              {
                title: "Форма",
                open: formOpen.value,
                "onUpdate:open": (open) => (formOpen.value = open),
              },
              () => [
                h("button", { disabled: true }, "Недоступно"),
                h(
                  "button",
                  { onClick: () => (confirmOpen.value = true) },
                  "Сохранить",
                ),
              ],
            ),
          showClosedDialog.value && h(Modal, { open: false }),
        ]),
    },
    { attachTo: document.body },
  );

  return { showForm, showClosedDialog };
}

function expectScrollLocked(locked: boolean) {
  const html = document.documentElement;
  expect(getComputedStyle(html).overflowY).toBe(locked ? "hidden" : "visible");
  expect(getComputedStyle(document.body).overflowY).toBe(
    locked ? "hidden" : "visible",
  );
}

describe("Modal", () => {
  it("после открытия подтверждения удаления фокусирует безопасное действие", async () => {
    mountFrame("default");
    await expect
      .element(page.getByRole("button", { name: "Отмена" }))
      .toHaveFocus();
  });

  it.each(["default", "table"])(
    "запускает сценарий из витрины для %s",
    async (state) => {
      const scenario = mountFrame(state);
      const result = await commands.replayScenario(scenario);
      expect(result.results.at(-1)).toMatchObject({
        passed: true,
        step: scenario.steps.length,
      });
    },
  );

  it("указывает проверку возврата фокуса после намеренной поломки", async () => {
    const scenario = mountFrame("default");
    const opener = page.getByRole("button", { name: "Открыть" }).element();
    const focus = vi
      .spyOn(opener as HTMLElement, "focus")
      .mockImplementation(() => undefined);
    try {
      const result = await commands.replayScenario(scenario);
      expect(result.passed).toBe(false);
      expect(result.results.slice(0, -1).every((step) => step.passed)).toBe(
        true,
      );
      expect(result.results.at(-1)).toMatchObject({
        step: scenario.steps.length,
        expected: { action: "focused", name: "Открыть" },
        passed: false,
        actual: {
          target: "visible",
          matchesExpected: false,
          focus: { after: { tag: "body" } },
        },
      });
      expect(result.results[3]?.actual?.events).toContainEqual({
        type: "keydown",
        count: 1,
      });
    } finally {
      focus.mockRestore();
    }
  });

  it("переносит фокус, зацикливает Tab и Shift+Tab и возвращает фокус по Escape", async () => {
    mountDialogs();
    const opener = page.getByRole("button", { name: "Открыть форму" });
    await opener.click();
    const dialog = page.getByRole("dialog", { name: "Форма" });
    const close = dialog.getByRole("button", { name: "Закрыть" });
    const save = dialog.getByRole("button", { name: "Сохранить" });
    await expect.element(close).toHaveFocus();
    expectScrollLocked(true);

    await userEvent.tab();
    await expect.element(save).toHaveFocus();
    await userEvent.tab();
    await expect.element(close).toHaveFocus();
    await userEvent.tab({ shift: true });
    await expect.element(save).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog).not.toBeInTheDocument();
    await expect.element(opener).toHaveFocus();
    expectScrollLocked(false);
  });

  it("оставляет активным только верхнее окно и хранит блокировку до закрытия нижнего окна", async () => {
    const { showForm, showClosedDialog } = mountDialogs();
    const opener = page.getByRole("button", { name: "Открыть форму" });
    await opener.click();
    const save = page.getByRole("button", { name: "Сохранить" });
    await save.click();
    const confirmation = page.getByRole("dialog", {
      name: "Сохранить изменения",
    });
    await expect
      .element(confirmation.getByRole("button", { name: "Закрыть" }))
      .toHaveFocus();
    expect(document.querySelectorAll(".modal[\u0069nert]")).toHaveLength(1);

    showClosedDialog.value = true;
    await nextTick();
    showClosedDialog.value = false;
    await nextTick();
    expectScrollLocked(true);

    await userEvent.keyboard("{Escape}");
    await expect.element(confirmation).not.toBeInTheDocument();
    await expect.element(save).toHaveFocus();
    expectScrollLocked(true);

    showForm.value = false;
    await nextTick();
    await expect.element(opener).toHaveFocus();
    expectScrollLocked(false);
  });

  it("восстанавливает исходный фокус, если нижнее окно размонтировали раньше верхнего", async () => {
    const { showForm } = mountDialogs();
    const opener = page.getByRole("button", { name: "Открыть форму" });
    await opener.click();
    await page.getByRole("button", { name: "Сохранить" }).click();
    showForm.value = false;
    await nextTick();
    expectScrollLocked(true);
    await userEvent.keyboard("{Escape}");
    await expect.element(opener).toHaveFocus();
    expectScrollLocked(false);
  });

  it("оставляет фокус внутри без доступных кнопок", async () => {
    mount(Modal, { props: { open: true }, attachTo: document.body });
    const dialog = page.getByRole("dialog", { name: "Диалог" });
    await expect.element(dialog).toHaveFocus();
    await userEvent.tab();
    await userEvent.tab({ shift: true });
    await expect.element(dialog).toHaveFocus();
  });
});
