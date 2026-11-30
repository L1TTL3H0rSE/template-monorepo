import { flushPromises, mount } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";
import { defineComponent, ref, type Ref } from "vue";

import { useCharacterProfile } from "~/composables/useCharacterProfile";
import type { Character, CharacterApi } from "~/contracts/character";

const first = {
  id: "first",
  name: "Эйра",
  status: "published",
  createdAt: new Date(),
} satisfies Character;
const second = { ...first, id: "second", name: "Ива" };
function mountProfile(
  id: Ref<string>,
  api: Pick<CharacterApi, "getById" | "rename">,
) {
  return mount(
    defineComponent({
      setup: () => useCharacterProfile(id, api),
      render: () => null,
    }),
  );
}

describe("профиль персонажа", () => {
  it("оставляет новый профиль при позднем ответе предыдущего чтения", async () => {
    const firstRead = Promise.withResolvers<Character>();
    const getById = vi.fn(async (id: string) =>
      id === first.id ? firstRead.promise : second,
    );
    const id = ref(first.id);
    const wrapper = mountProfile(id, { getById, rename: async () => first });

    expect(getById).toHaveBeenCalledWith(first.id);
    id.value = second.id;
    await flushPromises();
    expect(wrapper.vm.character).toEqual(second);

    firstRead.resolve(first);
    await flushPromises();
    expect(wrapper.vm.character).toEqual(second);
    wrapper.unmount();
  });

  it("при возврате к персонажу ждёт результат его уже начатого переименования", async () => {
    const write = Promise.withResolvers<Character>();
    const getById = vi.fn(async (id: string) =>
      id === first.id ? first : second,
    );
    const id = ref(first.id);
    const wrapper = mountProfile(id, {
      getById,
      rename: async () => write.promise,
    });

    await flushPromises();
    const saving = wrapper.vm.rename(first.id, "Эйра Полуночная");
    id.value = second.id;
    await flushPromises();
    expect(wrapper.vm.character).toEqual(second);

    id.value = first.id;
    expect(wrapper.vm.character).toBeUndefined();
    expect(getById.mock.calls).toEqual([[first.id], [second.id]]);
    const renamed = { ...first, name: "Эйра Полуночная" };
    write.resolve(renamed);
    await saving;
    await flushPromises();
    expect(wrapper.vm.character).toEqual(renamed);
    wrapper.unmount();
  });
});
