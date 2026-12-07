<script lang="ts" setup>
import { Button, Modal, TextField } from "@starter/components";
import { computed, nextTick, useId, useTemplateRef, watch } from "vue";

import CharacterCard, { type RemovalState } from "./CharacterCard.vue";

import type { Character } from "~/contracts/character";
import { characterPageFixture } from "~/utils/characterFixtures";
import { characterFrame } from "~/utils/designFrames";
import { useDesignMarkers } from "~/utils/designMarker";

const props = defineProps<{
  items: Pick<Character, "id" | "name" | "status">[];
  pending: boolean;
  error?: string | null;
  page: number;
  totalPages: number;
  saving: boolean;
  nameError?: string;
  createError?: string;
  create: () => Promise<void>;
  remove: (id: string) => Promise<void>;
}>();
const emit = defineEmits<{ previous: []; next: [] }>();
const search = defineModel<string>("search", { required: true });
const name = defineModel<string>("name", { required: true });
const createOpen = defineModel<boolean>("open", { required: true });

const removals = defineModel<Record<string, RemovalState | undefined>>(
  "removals",
  { default: () => ({}) },
);

const createFormId = useId();
const createForm = useTemplateRef<HTMLFormElement>("createForm");
const { designMarkerAttrs, vDesignFrame } = useDesignMarkers();

const listState = computed(() => {
  if (props.pending) {
    return "loading";
  }
  if (props.error) {
    return "error";
  }
  for (const { id } of props.items) {
    const removal = removals.value[id];
    if (removal) {
      return "pending" in removal ? "removing" : "remove-error";
    }
  }
  if (props.totalPages > 1) {
    if (props.page === 1) {
      return "paginated";
    }
    return props.page === props.totalPages
      ? "paginated-last"
      : "paginated-middle";
  }
  if (search.value.trim().length >= 2) {
    return props.items.length ? "search-results" : "no-results";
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
  if (props.nameError) {
    return name.value.trim().length > 60 ? "invalid-long" : "invalid";
  }
  return props.createError ? "create-failed" : "create";
});

const screen = computed(() =>
  characterFrame(listState.value, dialogState.value),
);
const fixture = computed(() =>
  characterPageFixture(
    props.page,
    props.totalPages,
    props.items,
    removals.value,
  ),
);

function setRemoval(id: string, value: RemovalState | undefined) {
  const next = { ...removals.value };
  if (value) {
    next[id] = value;
  } else {
    delete next[id];
  }
  removals.value = next;
}

watch(createForm, async (form) => {
  if (form) {
    await nextTick();
    form.querySelector("input")?.focus();
  }
});
</script>

<template>
  <section
    v-design-frame:screen="{ frame: screen, fixture }"
    class="characters"
  >
    <header class="characters__header">
      <h1 class="characters__title">Персонажи</h1>
      <Button
        v-design-frame="{
          frame: 'components/button/primary',
          element: 'create-character',
        }"
        label="Создать"
        @click="createOpen = true"
      />
    </header>

    <TextField
      v-model="search"
      v-design-frame="{
        frame: 'components/text-field/search',
        element: 'character-search',
      }"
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
    <p v-if="props.pending" class="characters__state">Загружаем…</p>
    <p v-else-if="props.error" class="characters__state" role="alert">
      {{ props.error }}
    </p>
    <p v-else-if="!props.items.length" class="characters__state">
      Ничего не найдено.
    </p>

    <div v-else class="characters__grid">
      <CharacterCard
        v-for="character in props.items"
        :key="character.id"
        v-design-frame="{
          frame: 'components/card/character',
          element: `character-card-${character.id}`,
        }"
        :character="character"
        :remove="props.remove"
        :removal="removals[character.id]"
        @update:removal="setRemoval(character.id, $event)"
      />
    </div>

    <nav v-if="props.totalPages > 1" class="characters__pagination">
      <Button
        v-design-frame="{ frame: screen, element: 'characters-previous-page' }"
        variant="outlined"
        size="small"
        label="Назад"
        :disabled="props.page <= 1"
        @click="emit('previous')"
      />
      <span>{{ props.page }} / {{ props.totalPages }}</span>
      <Button
        v-design-frame="{ frame: screen, element: 'characters-next-page' }"
        variant="outlined"
        size="small"
        label="Вперёд"
        :disabled="props.page >= props.totalPages"
        @click="emit('next')"
      />
    </nav>

    <Modal
      v-model:open="createOpen"
      class="characters__dialog"
      title="Новый персонаж"
      v-bind="
        designMarkerAttrs({ frame: screen, element: 'create-character-dialog' })
      "
    >
      <form
        :id="createFormId"
        ref="createForm"
        class="characters__form"
        novalidate
        @submit.prevent="!props.saving && props.create()"
      >
        <TextField
          v-model="name"
          v-design-frame="{
            frame: props.nameError
              ? 'components/text-field/with-error'
              : 'components/text-field/required',
            element: 'create-character-name',
          }"
          label="Имя"
          required
          :error="props.nameError"
        />
        <p v-if="props.createError" role="alert">{{ props.createError }}</p>
      </form>
      <template #footer>
        <Button
          variant="text"
          color="secondary"
          label="Отмена"
          @click="createOpen = false"
        />
        <Button
          v-design-frame="{
            frame: props.saving
              ? 'components/button/loading'
              : 'components/button/primary',
            element: 'submit-character',
          }"
          label="Создать"
          type="submit"
          :form="createFormId"
          :loading="props.saving"
          :disabled="props.saving"
        />
      </template>
    </Modal>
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
  &__form {
    display: grid;
    gap: var(--spacing-05);
  }

  &__state {
    margin: 0;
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
@media (max-width: $breakpoint-tablet) {
  :global(.modal__window.characters__dialog) {
    width: calc(100vw - var(--spacing-09));
    max-width: var(--modal-width-medium);
    padding: var(--spacing-08);
  }
}
</style>
