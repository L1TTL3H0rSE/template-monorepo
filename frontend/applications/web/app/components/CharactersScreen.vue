<script lang="ts" setup>
import { Button, Modal, TextField } from "@starter/components";
import { computed } from "vue";

import CharacterCard from "./CharacterCard.vue";

import type { Character } from "~/contracts/character";
import { characterFrame } from "~/utils/designFrames";

const props = defineProps<{
  items: Pick<Character, "id" | "name" | "status">[];
  pending: boolean;
  error?: string | null;
  page: number;
  totalPages: number;
  saving: boolean;
  nameError?: string;
  create: () => Promise<void>;
  remove: (id: string) => Promise<void>;
}>();
const emit = defineEmits<{ previous: []; next: [] }>();
const search = defineModel<string>("search", { required: true });
const name = defineModel<string>("name", { required: true });
const createOpen = defineModel<boolean>("open", { required: true });

const listState = computed(() => {
  if (props.pending) {
    return "loading";
  }
  if (props.error) {
    return "error";
  }
  return props.items.length ? "list" : "empty";
});
const dialogState = computed(() => {
  if (!createOpen.value) {
    return "closed";
  }
  if (props.saving) {
    return "saving";
  }
  return props.nameError ? "invalid" : "create";
});

const dev = import.meta.env.DEV;
</script>

<template>
  <section class="characters">
    <header class="characters__header">
      <h1 class="characters__title">Персонажи</h1>
      <Button
        :data-design-frame="dev ? 'components/button/primary' : undefined"
        label="Создать"
        @click="createOpen = true"
      />
    </header>

    <TextField
      v-model="search"
      :data-design-frame="dev ? 'components/text-field/search' : undefined"
      class="characters__search"
      type="search"
      placeholder="Поиск по имени"
      hint="Поиск начинается с двух символов"
    />

    <!--
      Три состояния списка описаны явно: загрузка, ошибка, пусто.
      Шаблон, в котором есть только v-for, показывает пустой экран и при
      загрузке, и при сбое сети — пользователь не может их различить.
    -->
    <p v-if="listState === 'loading'" class="characters__state">Загружаем…</p>
    <p v-else-if="listState === 'error'" class="characters__state" role="alert">
      {{ props.error }}
    </p>
    <p v-else-if="listState === 'empty'" class="characters__state">
      Ничего не найдено.
    </p>

    <div v-else class="characters__grid">
      <CharacterCard
        v-for="character in props.items"
        :key="character.id"
        :data-design-frame="dev ? 'components/card/character' : undefined"
        :character="character"
        :remove="props.remove"
      />
    </div>

    <nav v-if="props.totalPages > 1" class="characters__pagination">
      <Button
        variant="outlined"
        size="small"
        label="Назад"
        :disabled="props.page <= 1"
        @click="emit('previous')"
      />
      <span>{{ props.page }} / {{ props.totalPages }}</span>
      <Button
        variant="outlined"
        size="small"
        label="Вперёд"
        :disabled="props.page >= props.totalPages"
        @click="emit('next')"
      />
    </nav>

    <Modal v-model:open="createOpen" title="Новый персонаж">
      <TextField
        v-model="name"
        :data-design-frame="
          dev
            ? props.nameError
              ? 'components/text-field/with-error'
              : 'components/text-field/required'
            : undefined
        "
        label="Имя"
        required
        :error="props.nameError"
      />
      <template #footer>
        <Button
          variant="text"
          color="secondary"
          label="Отмена"
          @click="createOpen = false"
        />
        <Button
          label="Создать"
          :data-design-frame="
            dev
              ? props.saving
                ? 'components/button/loading'
                : 'components/button/primary'
              : undefined
          "
          :loading="props.saving"
          :on-click="props.create"
        />
      </template>
    </Modal>
    <slot v-if="dev" :screen="characterFrame(listState, dialogState)" />
  </section>
</template>

<style lang="scss" scoped>
.characters {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-06);

  &__header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--spacing-04);
  }

  &__title {
    margin: 0;
  }

  &__search {
    max-width: 360px;
  }

  &__state {
    color: var(--text-secondary-color);
  }

  &__grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
    gap: var(--spacing-05);
  }

  &__pagination {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--spacing-05);
  }
}
</style>
