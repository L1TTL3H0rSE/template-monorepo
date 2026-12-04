import { mount } from "@vue/test-utils";
import { expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import TextField from "../src/components/TextField.vue";

it("заменяет подсказку ошибкой и сохраняет постоянную инструкцию", async () => {
  const wrapper = mount(TextField, {
    attachTo: document.body,
    props: {
      label: "Имя",
      instruction: "Укажите имя на русском",
      hint: "От 2 до 60 символов",
      error: "Минимум 2 символа",
      "onUpdate:modelValue": async () => wrapper.setProps({ error: undefined }),
    },
  });

  try {
    const input = page.getByRole("textbox", { name: "Имя" });
    const error = page.getByRole("alert");
    await expect.element(error).toHaveTextContent("Минимум 2 символа");
    await expect.element(input).toHaveAttribute("aria-invalid", "true");
    const describedBy = wrapper.get("input").attributes("aria-describedby");
    expect(
      describedBy
        ?.split(" ")
        .map((id) => document.getElementById(id)?.textContent?.trim()),
    ).toEqual(["Укажите имя на русском", "Минимум 2 символа"]);
    expect(wrapper.get("input").attributes("size")).toBeUndefined();

    await userEvent.fill(input, "Эйра");
    await expect.element(error).not.toBeInTheDocument();
    await expect.element(input).not.toHaveAttribute("aria-invalid");
    expect(wrapper.get("input").attributes("aria-describedby")).toBe(
      describedBy,
    );
    expect(wrapper.get(".text-field__description").text()).toBe(
      "От 2 до 60 символов",
    );
  } finally {
    wrapper.unmount();
  }
});
