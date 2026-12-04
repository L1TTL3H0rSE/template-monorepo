<script setup lang="ts">
import { Avatar, Badge, Button, Card } from "@starter/components";

import AppLink from "./AppLink.vue";

import { CharacterActionError, type Character } from "~/contracts/character";
import { characterStatuses } from "~/utils/characterStatus";

export type RemovalState = { pending: true } | { error: string };

const props = defineProps<{
  character: Pick<Character, "id" | "name" | "status">;
  remove: (id: string) => Promise<void>;
}>();

const removal = defineModel<RemovalState>("removal");

async function removeCharacter() {
  removal.value = { pending: true };
  try {
    await props.remove(props.character.id);
    removal.value = undefined;
  } catch (caught) {
    if (!(caught instanceof CharacterActionError)) {
      removal.value = undefined;
      throw caught;
    }
    removal.value = { error: caught.message };
  }
}
</script>

<template>
  <Card variant="outlined" padding="compact">
    <div class="character-card__item">
      <Avatar :name="props.character.name" size="large" />
      <div class="character-card__meta">
        <h5 class="character-card__name">
          <AppLink
            :to="`/characters/${encodeURIComponent(props.character.id)}`"
          >
            {{ props.character.name }}
          </AppLink>
        </h5>
        <Badge subtle v-bind="characterStatuses[props.character.status]" />
      </div>
    </div>
    <template #footer>
      <Button
        variant="text"
        color="error"
        size="small"
        label="Удалить"
        :loading="removal && 'pending' in removal"
        :disabled="removal && 'pending' in removal"
        :on-click="removeCharacter"
      />
      <p
        v-if="removal && 'error' in removal"
        class="character-card__error"
        role="alert"
      >
        {{ removal.error }}
      </p>
    </template>
  </Card>
</template>

<style scoped lang="scss">
.character-card {
  &__item {
    display: flex;
    align-items: center;
    gap: var(--spacing-05);
  }

  &__meta {
    display: flex;
    flex-direction: column;
    gap: var(--spacing-02);
    min-width: 0;
  }

  &__error {
    margin: 0;
    color: var(--error-emphasis-color);
  }

  &__name {
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}
</style>
