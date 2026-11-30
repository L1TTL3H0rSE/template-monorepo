<script setup lang="ts">
import { Avatar, Badge, Button, Card } from "@starter/components";

import type { Character } from "~/contracts/character";
import { characterStatuses } from "~/utils/characterStatus";

defineProps<{
  character: Pick<Character, "id" | "name" | "status">;
  remove: (id: string) => Promise<void>;
}>();
</script>

<template>
  <Card variant="outlined" padding="compact">
    <div class="character-card__item">
      <Avatar :name="character.name" size="large" />
      <div class="character-card__meta">
        <h5 class="character-card__name">
          <NuxtLink :to="`/characters/${encodeURIComponent(character.id)}`">
            {{ character.name }}
          </NuxtLink>
        </h5>
        <Badge subtle v-bind="characterStatuses[character.status]" />
      </div>
    </div>
    <template #footer>
      <Button
        variant="text"
        color="error"
        size="small"
        label="Удалить"
        :on-click="() => remove(character.id)"
      />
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

  &__name {
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}
</style>
