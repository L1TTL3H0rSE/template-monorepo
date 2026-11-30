import { onMounted, ref, shallowRef, watch, type Ref } from "vue";

import type { Character, CharacterApi } from "~/contracts/character";

export function useCharacterProfile(
  id: Readonly<Ref<string>>,
  api: Pick<CharacterApi, "getById" | "rename">,
) {
  const mounted = ref(false);
  const attempt = ref(0);
  const character = shallowRef<Character>();
  const error = ref("");
  const writes = new Map<string, Promise<Character>>();

  function retry() {
    attempt.value++;
  }

  async function rename(requestedId: string, name: string): Promise<Character> {
    const writing = api.rename(requestedId, name);
    writes.set(requestedId, writing);
    try {
      return { ...(await writing) };
    } finally {
      writes.delete(requestedId);
    }
  }

  onMounted(() => {
    mounted.value = true;
  });

  watch(
    [id, mounted, attempt],
    async ([requestedId, ready], _, onCleanup) => {
      if (!ready) {
        return;
      }

      let current = true;
      onCleanup(() => {
        current = false;
      });
      character.value = undefined;
      error.value = "";

      try {
        // При возврате к персонажу чтение должно дождаться уже начатой записи.
        const writing = writes.get(requestedId);
        const found = writing
          ? await writing.catch(() => api.getById(requestedId))
          : await api.getById(requestedId);
        if (current) {
          character.value = { ...found };
        }
      } catch (caught) {
        if (current) {
          error.value =
            caught instanceof Error
              ? caught.message
              : "Не удалось загрузить персонажа";
        }
      }
    },
    { flush: "sync" },
  );

  return { character, error, rename, retry };
}
