import { enableAutoUnmount, mount } from "@vue/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { h, nextTick, ref } from "vue";

import "../src/assets/scss/global.scss";
import ModalFrame from "../src/components/Modal.frame.vue";
import Modal from "../src/components/Modal.vue";

enableAutoUnmount(afterEach);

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
  it("закрывает и повторно открывает диалог во фрейме default", async () => {
    mount(ModalFrame, { props: { state: "default" }, attachTo: document.body });
    const dialog = page.getByRole("dialog", { name: "Удалить персонажа?" });
    await expect.element(dialog).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog).not.toBeInTheDocument();
    await page.getByRole("button", { name: "Открыть" }).click();
    await expect.element(dialog).toBeVisible();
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
