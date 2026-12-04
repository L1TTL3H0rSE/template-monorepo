<script setup lang="ts">
import {
  Avatar,
  Badge as StatusBadge,
  Button,
  Card,
  TextField,
} from "@starter/components";
import { useEventListener } from "@vueuse/core";
import {
  computed,
  nextTick,
  onScopeDispose,
  shallowRef,
  ref,
  useId,
} from "vue";

import { useCharacterForm } from "~/composables/useCharacterForm";
import type { Character } from "~/contracts/character";
import { characterFixtureId } from "~/utils/characterFixtures";
import { characterStatuses } from "~/utils/characterStatus";
import {
  characterProfileFrame,
  type ProfileEditorState,
} from "~/utils/designFrames";
import { useDesignMarkers } from "~/utils/designMarker";

const props = defineProps<{
  character: Character;
  rename: (id: string, name: string) => Promise<Character>;
  initialState?: ProfileEditorState;
  initialRejection?: { name: string; message: string };
}>();

const { vDesignFrame } = useDesignMarkers();

const saved = shallowRef(props.character);

const { form, actionError, submit, validate, NAME_MIN, NAME_MAX } =
  useCharacterForm({
    name:
      props.initialState === "invalid"
        ? ""
        : (props.initialRejection?.name ?? saved.value.name),
  });
if (props.initialState === "invalid-long") {
  form.values.name = "А".repeat(NAME_MAX + 1);
}
if (props.initialState === "invalid" || props.initialState === "invalid-long") {
  validate();
}

if (props.initialRejection) {
  form.setErrors({ name: props.initialRejection.message });
}

const headingId = useId();
const formHeadingId = useId();

const editing = ref(
  Boolean(props.initialState && props.initialState !== "view"),
);
const editor = ref<HTMLFormElement>();
const renameAction = ref<HTMLDivElement>();
const notice = ref("");

const saving = computed(
  () => props.initialState === "saving" || form.submitting.value,
);
const state = computed<ProfileEditorState>(() => {
  if (!editing.value) {
    return "view";
  }
  if (saving.value) {
    return "saving";
  }
  const length = form.values.name.trim().length;
  if (form.errors.name && length < NAME_MIN) {
    return "invalid";
  }
  if (form.errors.name && length > NAME_MAX) {
    return "invalid-long";
  }
  return form.errors.name ? "name-taken" : "edit";
});
const fieldFrame = computed(() => {
  if (state.value === "invalid") {
    return "components/text-field/profile-name-short";
  }
  if (state.value === "invalid-long") {
    return "components/text-field/profile-name-long";
  }
  if (state.value === "name-taken") {
    return "components/text-field/profile-name-taken";
  }
  return "components/text-field/profile-name";
});
const screen = computed(() => characterProfileFrame(state.value));
const fixture = computed(() => characterFixtureId(saved.value));
const createdAt = computed(() =>
  new Intl.DateTimeFormat("ru-RU", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(saved.value.createdAt),
);

let active = true;

async function openEditor() {
  notice.value = "";
  actionError.value = "";
  form.reset({ name: saved.value.name });
  editing.value = true;
  await nextTick();
  const input = editor.value?.querySelector("input");
  input?.focus();
  input?.select();
}

async function closeEditor() {
  editing.value = false;
  await nextTick();
  renameAction.value?.querySelector("button")?.focus();
}

async function cancel() {
  if (!saving.value) {
    await closeEditor();
  }
}

async function save() {
  if (saving.value) {
    return;
  }
  const updated = await submit(async ({ name }) => {
    const result = await props.rename(saved.value.id, name.trim());
    if (active) {
      saved.value = result;
    }
  });
  if (!active) {
    return;
  }
  if (updated) {
    await closeEditor();
    notice.value = "Имя сохранено";
  } else {
    editor.value?.querySelector("input")?.focus();
  }
}

onScopeDispose(() => {
  active = false;
});

useEventListener(editor, "keydown", async (event) => {
  if (event.key === "Escape" && !event.isComposing) {
    event.preventDefault();
    await cancel();
  }
});
</script>

<template>
  <Card
    v-design-frame:screen="{ frame: screen, fixture: fixture ?? '' }"
    class="character-profile"
    variant="outlined"
    :aria-labelledby="headingId"
  >
    <div class="character-profile__content">
      <p class="character-profile__label">Персонаж</p>
      <div class="character-profile__identity">
        <Avatar :name="saved.name" size="large" />
        <h1 :id="headingId">{{ saved.name }}</h1>
      </div>
      <form
        v-if="editing"
        ref="editor"
        class="character-profile__editor"
        :aria-labelledby="formHeadingId"
        novalidate
        @submit.prevent="save"
      >
        <h2 :id="formHeadingId">Редактирование имени</h2>
        <TextField
          v-model="form.values.name"
          v-design-frame="{ frame: fieldFrame, element: 'profile-name' }"
          :disabled="saving"
          label="Имя персонажа"
          :instruction="`От ${NAME_MIN} до ${NAME_MAX} символов`"
          :error="form.errors.name"
          required
          @update:model-value="form.setErrors({})"
        />
        <p v-if="actionError" role="alert">{{ actionError }}</p>
        <div class="character-profile__actions">
          <Button
            type="submit"
            label="Сохранить"
            :disabled="saving"
            :loading="saving"
          />
          <Button
            label="Отмена"
            variant="outlined"
            color="secondary"
            :disabled="saving"
            @click="cancel"
          />
        </div>
      </form>
      <div v-else ref="renameAction">
        <Button label="Переименовать" variant="outlined" @click="openEditor" />
      </div>
      <dl class="character-profile__details">
        <div>
          <dt>Статус</dt>
          <dd>
            <StatusBadge subtle v-bind="characterStatuses[saved.status]" />
          </dd>
        </div>
        <div>
          <dt>Дата создания</dt>
          <dd>
            <time :datetime="saved.createdAt.toISOString()">{{
              createdAt
            }}</time>
          </dd>
        </div>
      </dl>
      <p class="character-profile__notice" role="status">{{ notice }}</p>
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
