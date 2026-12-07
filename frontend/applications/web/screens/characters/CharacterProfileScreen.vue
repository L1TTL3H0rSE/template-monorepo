<script setup lang="ts">
import {
  Avatar,
  Badge as StatusBadge,
  Button,
  Card,
  TextField,
} from "@starter/components";
import { useEventListener } from "@vueuse/core";
import { computed, ref, useId, watch } from "vue";

import { characterStatuses } from "./characterStatus";
import type { CharacterProfileData } from "./model";
import { useDesignMarkers } from "../ui/designMarker";

const props = defineProps<{
  character: CharacterProfileData;
  editing: boolean;
  saving: boolean;
  notice: string;
  instruction: string;
  nameError?: string;
  actionError?: string;
  fieldFrame?: string;
  screen?: string;
  fixture?: string;
}>();
const emit = defineEmits<{ edit: []; cancel: []; save: [] }>();
const name = defineModel<string>("name", { required: true });

const { vDesignFrame } = useDesignMarkers();
const headingId = useId();
const formHeadingId = useId();

const editor = ref<HTMLFormElement>();
const renameAction = ref<HTMLDivElement>();

const createdAt = computed(() =>
  new Intl.DateTimeFormat("ru-RU", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(props.character.createdAt),
);

watch(
  () => props.editing,
  (editing) => {
    if (editing) {
      const input = editor.value?.querySelector("input");
      input?.focus();
      input?.select();
    } else {
      renameAction.value?.querySelector("button")?.focus();
    }
  },
  { flush: "post" },
);

watch(
  () => [props.nameError, props.actionError],
  ([nameError, actionError]) => {
    if (nameError || actionError) {
      editor.value?.querySelector("input")?.focus();
    }
  },
  { flush: "post" },
);

useEventListener(editor, "keydown", (event) => {
  if (event.key === "Escape" && !event.isComposing) {
    event.preventDefault();
    emit("cancel");
  }
});
</script>

<template>
  <Card
    v-design-frame:screen="{
      frame: props.screen,
      fixture: props.fixture ?? '',
    }"
    class="character-profile"
    variant="outlined"
    :aria-labelledby="headingId"
  >
    <div class="character-profile__content">
      <p class="character-profile__label">Персонаж</p>
      <div class="character-profile__identity">
        <Avatar :name="props.character.name" size="large" />
        <h1 :id="headingId">{{ props.character.name }}</h1>
      </div>
      <form
        v-if="props.editing"
        ref="editor"
        class="character-profile__editor"
        :aria-labelledby="formHeadingId"
        novalidate
        @submit.prevent="emit('save')"
      >
        <h2 :id="formHeadingId">Редактирование имени</h2>
        <TextField
          v-model="name"
          v-design-frame="{ frame: props.fieldFrame, element: 'profile-name' }"
          :disabled="props.saving"
          label="Имя персонажа"
          :instruction="props.instruction"
          :error="props.nameError"
          required
        />
        <p v-if="props.actionError" role="alert">{{ props.actionError }}</p>
        <div class="character-profile__actions">
          <Button
            type="submit"
            label="Сохранить"
            :disabled="props.saving"
            :loading="props.saving"
          />
          <Button
            label="Отмена"
            variant="outlined"
            color="secondary"
            :disabled="props.saving"
            @click="emit('cancel')"
          />
        </div>
      </form>
      <div v-else ref="renameAction">
        <Button
          label="Переименовать"
          variant="outlined"
          @click="emit('edit')"
        />
      </div>
      <dl class="character-profile__details">
        <div>
          <dt>Статус</dt>
          <dd>
            <StatusBadge
              subtle
              v-bind="characterStatuses[props.character.status]"
            />
          </dd>
        </div>
        <div>
          <dt>Дата создания</dt>
          <dd>
            <time :datetime="props.character.createdAt.toISOString()">{{
              createdAt
            }}</time>
          </dd>
        </div>
      </dl>
      <p class="character-profile__notice" role="status">{{ props.notice }}</p>
    </div>
  </Card>
</template>

<style scoped lang="scss">
.character-profile {
  --card-padding: clamp(var(--spacing-06), 3vw, var(--spacing-09));
  max-width: 65rem;
  margin-inline: auto;

  &__content {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--spacing-06);
  }

  &__identity {
    display: flex;
    align-items: center;
    gap: var(--spacing-05);
  }

  h1 {
    margin: 0;
    font-size: clamp(
      var(--type-h-4-font-size),
      3.2vw,
      var(--type-h-3-font-size)
    );
    line-height: 1.15;
    letter-spacing: normal;
    overflow-wrap: anywhere;
  }

  h2 {
    margin: 0;
    font-size: var(--type-h-5-font-size);
    line-height: 1.3;
  }

  &__label,
  dt {
    margin: 0;
    color: var(--text-secondary-color);
  }

  &__editor {
    display: grid;
    gap: var(--spacing-05);
    width: 100%;
    max-width: 28rem;
    padding: var(--spacing-05);
    border-radius: $radius-medium;
    background: var(--primary-light-color);
  }

  &__actions,
  &__details {
    display: flex;
    flex-wrap: wrap;
    gap: var(--spacing-04);
  }

  &__details {
    gap: var(--spacing-06) var(--spacing-08);
    width: 100%;
    margin: 0;
    padding-top: var(--spacing-06);
    border-top: 1px solid var(--divider-default-color);
  }

  dd {
    display: flex;
    align-items: center;
    min-height: 1.625rem;
    margin: var(--spacing-02) 0 0;
  }

  &__notice {
    margin: 0;
    color: var(--success-emphasis-color);

    &:empty {
      position: absolute;
    }
  }
}
</style>
