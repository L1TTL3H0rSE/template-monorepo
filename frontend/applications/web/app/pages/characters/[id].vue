<script setup lang="ts">
import CharacterProfilePending from "#screens/characters/components/CharacterProfilePending.vue";
import { useApi } from "~/api/api";
import CharacterProfileEditor from "~/components/CharacterProfileEditor.vue";
import { useCharacterProfile } from "~/composables/useCharacterProfile";
import { characterProfileFrame } from "~/utils/designFrames";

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
  <CharacterProfileEditor
    v-if="character"
    :key="character.id"
    :character="character"
    :rename="rename"
  />
  <CharacterProfilePending
    v-else
    :error="error"
    :screen="characterProfileFrame(error ? 'page-error' : 'page-loading')"
    @retry="retry"
  />
</template>
