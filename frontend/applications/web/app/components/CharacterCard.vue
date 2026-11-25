<script setup lang="ts">
import { Avatar, Badge, Button, Card } from "@starter/components";

import type { Character, CharacterStatus } from "~/contracts/character";

defineProps<{
  character: Pick<Character, "id" | "name" | "status">;
  remove: (id: string) => Promise<void>;
}>();

const STATUS_TONE: Record<CharacterStatus, "success" | "neutral" | "warning"> =
  {
    published: "success",
    draft: "warning",
    archived: "neutral",
  };
const STATUS_LABEL: Record<CharacterStatus, string> = {
  published: "Опубликован",
  draft: "Черновик",
  archived: "В архиве",
};
</script>

<template>
  <Card variant="outlined" padding="compact">
    <div class="character-card__item">
      <Avatar :name="character.name" size="large" />
      <div class="character-card__meta">
        <h5 class="character-card__name">{{ character.name }}</h5>
        <Badge
          subtle
          :tone="STATUS_TONE[character.status]"
          :label="STATUS_LABEL[character.status]"
        />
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
