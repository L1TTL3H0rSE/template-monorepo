import { mount } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { defineComponent, h } from "vue";

import Button from "../src/components/Button.vue";
import { componentsConfigKey } from "../src/composables/useComponentsConfig";

/**
 * Тест на контракт разметки, а не на стили.
 *
 * Проверяется то, на что опирается вся система стилей: модификаторы приходят
 * АТРИБУТАМИ, а булев модификатор при `false` атрибута не создаёт. Если это
 * сломать, селекторы `[variant="..."]` перестанут срабатывать молча — CSS не
 * умеет сообщать, что не нашёл элемент.
 *
 * Этот файл заодно демонстрирует, зачем нужен рендер: без mount компонент
 * попал бы в отчёт покрытия импортом и показал бы ложные 100%
 * (см. vitest.config.ts).
 */
describe("Button", () => {
  it("переносит модификаторы в атрибуты", () => {
    const wrapper = mount(Button, {
      props: {
        label: "Действие",
        variant: "outlined",
        size: "large",
        color: "error",
      },
    });

    expect(wrapper.attributes("variant")).toBe("outlined");
    expect(wrapper.attributes("size")).toBe("large");
    expect(wrapper.attributes("color")).toBe("error");
  });

  // Селектор [is-loading] работает только если при false атрибут отсутствует.
  it("не создаёт булев атрибут в выключенном состоянии", () => {
    const wrapper = mount(Button, { props: { label: "Действие" } });

    expect(wrapper.attributes("is-loading")).toBeUndefined();
    expect(wrapper.attributes("aria-busy")).toBeUndefined();
  });

  it("помечает состояние загрузки для вспомогательных технологий", () => {
    const wrapper = mount(Button, {
      props: { label: "Действие", loading: true },
    });

    expect(wrapper.attributes("is-loading")).toBe("true");
    expect(wrapper.attributes("aria-busy")).toBe("true");
    expect(wrapper.find(".button__loader").exists()).toBe(true);
  });

  it("не вызывает обработчик в заблокированном состоянии", async () => {
    let calls = 0;
    const wrapper = mount(Button, {
      props: { label: "Действие", disabled: true, onClick: () => calls++ },
    });

    await wrapper.trigger("click");

    expect(calls).toBe(0);
  });

  // Иконка без подписи обязана нести доступное имя, иначе кнопка для
  // скринридера безымянная.
  it("выводит доступное имя из title для иконочной кнопки", () => {
    const wrapper = mount(Button, {
      props: {
        variant: "icon",
        title: "Закрыть",
        icon: () => h("svg"),
      },
    });

    expect(wrapper.attributes("aria-label")).toBe("Закрыть");
  });

  it("не подменяет явно заданный aria-label", () => {
    const wrapper = mount(Button, {
      props: { label: "Ок", ariaLabel: "Подтвердить удаление" },
    });

    expect(wrapper.attributes("aria-label")).toBe("Подтвердить удаление");
  });
});

describe("Button в режиме ссылки", () => {
  it("использует адаптер для внутреннего маршрута", () => {
    const linkComponent = defineComponent({
      props: { to: { type: String, required: true } },
      setup(props, { slots }) {
        return () => h("a", { href: `/preview${props.to}` }, slots.default?.());
      },
    });
    const wrapper = mount(Button, {
      props: { label: "Профиль", to: "/characters/id" },
      attrs: { target: "_blank", rel: "noopener" },
      global: { provide: { [componentsConfigKey]: { linkComponent } } },
    });

    expect(wrapper.get("a").attributes()).toMatchObject({
      href: "/preview/characters/id",
      target: "_blank",
      rel: "noopener",
    });
    expect(wrapper.attributes("type")).toBeUndefined();
  });

  it("даёт href приоритет и использует нативную ссылку без адаптера", () => {
    const wrapper = mount(Button, {
      props: { label: "Описание", to: "/characters", href: "#details" },
    });

    expect(wrapper.get("a").attributes("href")).toBe("#details");
  });

  it("поддерживает клавиатурную навигацию и в обработчике доступно событие", async () => {
    const click = vi.fn((event: MouseEvent) => event.preventDefault());
    const wrapper = mount(Button, {
      attachTo: document.body,
      props: { label: "Профиль", to: "/characters", onClick: click },
    });
    try {
      const link = page.getByRole("link", { name: "Профиль" });
      await expect.element(link).toHaveAttribute("href", "/characters");
      await userEvent.tab();
      await expect.element(link).toHaveFocus();
      await userEvent.keyboard("{Enter}");
      expect(click).toHaveBeenCalledOnce();
    } finally {
      wrapper.unmount();
    }
  });

  it.each([{ loading: true }, { disabled: true }])(
    "блокирует переход и событие, пока ссылка недоступна (%o)",
    async (state) => {
      const click = vi.fn();
      const wrapper = mount(Button, {
        props: {
          label: "Профиль",
          to: "/characters",
          ...state,
          onClick: click,
        },
      });

      expect(wrapper.get("a").attributes()).toMatchObject({
        role: "link",
        "aria-disabled": "true",
      });
      expect(wrapper.attributes("href")).toBeUndefined();
      await wrapper.trigger("click");
      expect(click).not.toHaveBeenCalled();
    },
  );
});

it("активирует боковое действие отдельной нативной кнопкой", async () => {
  const mainAction = vi.fn();
  const sideAction = vi.fn();
  const wrapper = mount(Button, {
    attachTo: document.body,
    props: {
      label: "Основное действие",
      onClick: mainAction,
      sideIcon: () => h("svg"),
      sideAriaLabel: "Открыть список действий",
      onSideClick: sideAction,
    },
  });
  try {
    const main = page.getByRole("button", { name: "Основное действие" });
    const side = page.getByRole("button", { name: "Открыть список действий" });

    await main.click();
    expect(mainAction).toHaveBeenCalledOnce();
    await side.click();
    await userEvent.keyboard("{Enter}");
    expect(sideAction).toHaveBeenCalledTimes(2);
    expect(mainAction).toHaveBeenCalledOnce();
  } finally {
    wrapper.unmount();
  }
});
