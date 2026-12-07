import { ref } from "vue";

import { CharacterActionError } from "../contracts/character";

import type { RemovalState } from "#screens/characters/model";

export function useCharacterRemoval(remove: (id: string) => Promise<void>) {
  const removals = ref<Record<string, RemovalState | undefined>>({});

  async function removeCharacter(id: string) {
    const current = removals.value[id];
    if (current && "pending" in current) {
      return;
    }
    removals.value[id] = { pending: true };
    try {
      await remove(id);
      delete removals.value[id];
    } catch (caught) {
      if (!(caught instanceof CharacterActionError)) {
        delete removals.value[id];
        throw caught;
      }
      removals.value[id] = { error: caught.message };
    }
  }

  return { removals, removeCharacter };
}
