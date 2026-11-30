<script setup lang="ts">
import {
  Avatar,
  Badge,
  Button,
  Card,
  Modal,
  TextField,
} from "@starter/components";
import { ref } from "vue";

import { exampleCharacters } from "../app/adapters/mock/characters";
import CharacterCard from "../app/components/CharacterCard.vue";
import { useCharacterForm } from "../app/composables/useCharacterForm";

const props = defineProps<{ group: string; state: string }>();
const sizes = ["small", "medium", "large"] as const;
const avatarSizes = [...sizes, "huge"] as const;
const colors = [
  "primary",
  "secondary",
  "success",
  "warning",
  "error",
  "info",
] as const;
const tones = [
  "neutral",
  "primary",
  "success",
  "warning",
  "error",
  "info",
] as const;
const variants = ["default", "outlined", "text", "icon"] as const;
const {
  NAME_MIN,
  NAME_MAX,
  form: profileForm,
  validate,
} = useCharacterForm({
  name: props.state === "profile-name-short" ? "" : exampleCharacters[0]!.name,
});
if (props.state === "profile-name-long") {
  profileForm.values.name = "А".repeat(NAME_MAX + 1);
}
if (
  props.state === "profile-name-short" ||
  props.state === "profile-name-long"
) {
  validate();
}

const open = ref(true);
const count = ref(0);
const removed = ref(false);
const name = ref(props.state === "disabled" ? "Недоступно" : "");

const save = () => new Promise<void>((resolve) => setTimeout(resolve, 1500));

async function remove() {
  removed.value = true;
}
</script>

<template>
  <div v-if="group === 'components/avatar'" class="samples">
    <template v-if="state === 'sizes'"
      ><Avatar
        v-for="size in avatarSizes"
        :key="size"
        :size="size"
        name="Аргус Филч"
    /></template>
    <Avatar
      v-else
      name="Аргус Филч"
      :square="state === 'square'"
      :size="state === 'initials' ? 'medium' : 'large'"
      :src="state === 'broken-image' ? 'data:image/png;base64,AA==' : undefined"
    />
  </div>
  <div v-else-if="group === 'components/badge'" class="samples">
    <Badge
      v-for="tone in tones"
      :key="tone"
      :tone="tone"
      :subtle="state === 'subtle'"
      :label="tone"
    />
  </div>
  <div v-else-if="group === 'components/button'" class="samples">
    <template v-if="state === 'sizes'"
      ><Button v-for="size in sizes" :key="size" :size="size" :label="size"
    /></template>
    <template v-else-if="state === 'variants'"
      ><Button
        v-for="variant in variants"
        :key="variant"
        :variant="variant"
        :label="variant"
    /></template>
    <template v-else-if="state === 'colors'"
      ><Button
        v-for="color in colors"
        :key="color"
        :color="color"
        :label="color"
    /></template>
    <Button
      v-else-if="state === 'async-click'"
      label="Сохранить"
      :on-click="save"
    />
    <Button
      v-else
      label="Действие"
      :disabled="state === 'disabled'"
      :loading="state === 'loading'"
    />
  </div>
  <div v-else-if="group === 'components/card'" style="max-width: 420px">
    <template v-if="state === 'character'">
      <CharacterCard
        v-if="!removed"
        :character="exampleCharacters[0]!"
        :remove="remove"
      />
      <p v-else role="status">Карточка удалена.</p>
    </template>
    <Card
      v-else
      title="Карточка персонажа"
      :variant="state === 'outlined' ? 'outlined' : 'elevated'"
    >
      <p>Содержимое карточки персонажа.</p>
      <p v-if="state === 'with-action'" role="status">Выполнено: {{ count }}</p>
      <template
        v-if="state === 'with-footer' || state === 'with-action'"
        #footer
      >
        <Button
          v-if="state === 'with-action'"
          label="Выполнить действие"
          @click="count++"
        />
        <span v-else>Обновлено сегодня</span>
      </template>
    </Card>
  </div>
  <div v-else-if="group === 'components/modal'">
    <Button label="Открыть" @click="open = true" />
    <Modal
      v-model:open="open"
      :size="state === 'large' ? 'large' : 'medium'"
      :close-on-backdrop="state !== 'persistent-backdrop'"
      :title="
        state === 'large' ? 'Редактирование анкеты' : 'Удалить персонажа?'
      "
    >
      <p>Действие необратимо.</p>
      <template #footer>
        <Button
          variant="text"
          color="secondary"
          label="Отмена"
          @click="open = false"
        />
        <Button color="error" label="Удалить" @click="open = false" />
      </template>
    </Modal>
  </div>
  <div v-else class="field-samples">
    <template v-if="state === 'sizes'"
      ><TextField
        v-for="size in sizes"
        :key="size"
        :size="size"
        :label="size"
        placeholder="Введите имя"
    /></template>
    <TextField
      v-else-if="state === 'search'"
      v-model="name"
      type="search"
      placeholder="Поиск по имени"
      hint="Поиск начинается с двух символов"
    />
    <TextField
      v-else-if="state.startsWith('profile-name')"
      v-model="profileForm.values.name"
      label="Имя персонажа"
      :hint="`От ${NAME_MIN} до ${NAME_MAX} символов`"
      :error="profileForm.errors.name"
      required
      @update:model-value="profileForm.setErrors({})"
    />
    <TextField
      v-else
      v-model="name"
      :label="
        state === 'required' || state === 'with-error' ? 'Имя' : 'Имя персонажа'
      "
      placeholder="Введите имя"
      :disabled="state === 'disabled'"
      :required="state === 'required' || state === 'with-error'"
      :hint="state === 'with-hint' ? 'От 2 до 60 символов' : undefined"
      :error="state === 'with-error' ? 'Минимум 2 символа' : undefined"
    />
  </div>
</template>
