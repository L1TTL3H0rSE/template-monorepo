<script setup lang="ts">
import { useApi } from "~/api/api";
import CharacterProfilePending from "~/components/CharacterProfilePending.vue";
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
  />
  <CharacterProfilePending v-else :error="error" @retry="retry" />
</template>
