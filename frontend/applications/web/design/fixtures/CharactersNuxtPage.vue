<script setup lang="ts">
import NuxtFixtureHost from "#opendesign-fixture";
import type { FixtureRequest } from "#opendesign-fixture-protocol";
import { MockCharacterAdapter } from "~/adapters/mock/character-adapter";
import { exampleCharacters } from "~/adapters/mock/characters";
import { apiPort } from "~/api/api";

const frame = String(useRoute().meta.designFixture);
const router = useRouter();
const { vueApp } = useNuxtApp();

async function openRoute({ selection }: FixtureRequest) {
  let path = "/characters";
  if (frame === "screens/character-profile/view") {
    const id = selection.fixture ?? exampleCharacters[0]!.id;
    if (!exampleCharacters.some((character) => character.id === id)) {
      throw new Error("Неизвестная фикстура профиля");
    }
    path += "/" + id;
  } else if (frame !== "screens/characters/list" || selection.fixture) {
    throw new Error("Маршрут не поддерживает эту фикстуру");
  }

  // Порт принадлежит этому экземпляру SPA. Соседние вкладки сохраняют свою
  // настройку HTTP, а переходы между страницами здесь видят одни и те же данные.
  vueApp.provide(apiPort, { characters: new MockCharacterAdapter() });
  if ((await router.replace(path)) || router.currentRoute.value.path !== path) {
    throw new Error("Не удалось открыть выбранный маршрут приложения");
  }
}
</script>

<template>
  <NuxtFixtureHost :frame-id="frame" :open-route="openRoute" />
</template>
