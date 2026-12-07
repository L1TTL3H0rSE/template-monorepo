import { computed, onScopeDispose, ref, shallowRef } from "vue";

import { useCharacterForm } from "./useCharacterForm";
import { characterFixtureId } from "../adapters/characterDesign";
import type { Character } from "../contracts/character";
import {
  characterProfileFrame,
  type ProfileEditorState,
} from "../utils/designFrames";

interface InitialEditor {
  open: boolean;
  saving: boolean;
  name: string;
  nameError?: string;
}

export function useCharacterProfileEditor(
  character: Character,
  rename: (id: string, name: string) => Promise<Character>,
  initial?: InitialEditor,
) {
  const { form, actionError, submit, NAME_MIN, NAME_MAX } = useCharacterForm({
    name: initial?.name ?? character.name,
  });
  const saved = shallowRef(character);
  const editing = ref(initial?.open ?? false);
  const notice = ref("");
  if (initial?.nameError) {
    form.setErrors({ name: initial.nameError });
  }

  const saving = computed(() => initial?.saving || form.submitting.value);
  const state = computed<ProfileEditorState>(() => {
    if (!editing.value) {
      return "view";
    }
    if (saving.value) {
      return "saving";
    }
    if (!form.errors.name) {
      return "edit";
    }
    const length = form.values.name.trim().length;
    if (length < NAME_MIN) {
      return "invalid";
    }
    return length > NAME_MAX ? "invalid-long" : "name-taken";
  });

  const fieldFrame = computed(() => {
    switch (state.value) {
      case "invalid":
        return "components/text-field/profile-name-short";
      case "invalid-long":
        return "components/text-field/profile-name-long";
      case "name-taken":
        return "components/text-field/profile-name-taken";
      default:
        return "components/text-field/profile-name";
    }
  });
  const screen = computed(() => characterProfileFrame(state.value));
  const fixture = computed(() => characterFixtureId(saved.value));
  let active = true;

  function openEditor() {
    notice.value = "";
    actionError.value = "";
    form.reset({ name: saved.value.name });
    editing.value = true;
  }

  function cancel() {
    if (!saving.value) {
      editing.value = false;
    }
  }

  async function save() {
    if (saving.value) {
      return;
    }
    const updated = await submit(async ({ name }) => {
      const result = await rename(saved.value.id, name.trim());
      if (active) {
        saved.value = result;
      }
    });
    if (active && updated) {
      editing.value = false;
      notice.value = "Имя сохранено";
    }
  }

  onScopeDispose(() => {
    active = false;
  });

  return {
    saved,
    editing,
    saving,
    notice,
    form,
    actionError,
    instruction: `От ${NAME_MIN} до ${NAME_MAX} символов`,
    fieldFrame,
    screen,
    fixture,
    openEditor,
    cancel,
    save,
  };
}
