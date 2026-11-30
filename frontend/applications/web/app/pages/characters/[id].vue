<script setup lang="ts">
import { Button } from "@starter/components";

import { useApi } from "~/api/api";
import CharacterProfileScreen from "~/components/CharacterProfileScreen.vue";
import { useCharacterProfile } from "~/composables/useCharacterProfile";

definePageMeta({
  key: false,
  validate: (route) =>
    typeof route.params.id === "string" &&
    /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/iu.test(route.params.id),
});
useHead({ title: "Профиль персонажа" });

const route = useRoute();

const id = computed(() => String(route.params.id));

const { character, error, rename, retry } = useCharacterProfile(
  id,
  useApi().characters,
);
</script>

<template>
  <CharacterProfileScreen
    v-if="character"
    :key="character.id"
    :character="character"
    :rename="rename"
  >
    <template #default="{ screen }">
      <DevOnly><LazyDesignInspector :screen="screen" /></DevOnly>
    </template>
  </CharacterProfileScreen>
  <section v-else>
    <h1>Профиль персонажа</h1>
    <template v-if="error">
      <p role="alert">{{ error }}</p>
      <Button label="Повторить" variant="outlined" @click="retry" />
    </template>
    <p v-else role="status">Загружаем…</p>
  </section>
</template>
