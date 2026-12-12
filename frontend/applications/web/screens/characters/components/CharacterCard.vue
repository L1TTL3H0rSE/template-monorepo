<script setup lang="ts">
import { Avatar, Badge, Button, Card } from "@starter/components";

import AppLink from "../../ui/AppLink.vue";
import { characterStatuses } from "../characterStatus";
import type { CharacterCardData, RemovalState } from "../model";

const props = defineProps<{
  character: CharacterCardData;
  removal?: RemovalState;
}>();
const emit = defineEmits<{ remove: [id: string] }>();
</script>

<template>
  <Card variant="outlined" padding="compact">
    <div class="character-card__item">
      <Avatar :name="props.character.name" size="large" />
      <div class="character-card__meta">
        <h2 class="character-card__name">
          <AppLink
            :to="`/characters/${encodeURIComponent(props.character.id)}`"
          >
            {{ props.character.name }}
          </AppLink>
        </h2>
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
        @click="emit('remove', props.character.id)"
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
    @include typography(h-5);
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}
</style>
