<script lang="ts" setup>
import { Card } from "@starter/components";
import { computed } from "vue";

import DesignLinks from "./DesignLinks.vue";

import { designFileUrl } from "~/utils/designFrames";

const props = defineProps<{ projectUrl?: string }>();
const gallery = computed(() => designFileUrl(props.projectUrl, "index.html"));
</script>

<template>
  <section class="home">
    <h1 class="home__title">Шаблон проекта</h1>
    <DesignLinks
      :project-url="props.projectUrl"
      :files="[{ label: 'Главная', file: 'screens/home/default' }]"
    />
    <p class="home__lead">
      Go-бэкенд, pnpm-workspace, дизайн-система с OpenDesign и Nuxt-приложение.
      Паттерны разобраны в каталоге <code>docs/</code>.
    </p>

    <div class="home__cards">
      <Card title="Дизайн-система">
        <p>
          Токены, BEM с модификаторами-атрибутами и витрина OpenDesign в
          <code>frontend/opendesign</code>.
        </p>
        <template #footer>
          <a
            v-if="gallery"
            :href="gallery"
            target="_blank"
            rel="noopener noreferrer"
            >Открыть витрину в OpenDesign</a
          >
          <code v-else>pnpm build:opendesign</code>
        </template>
      </Card>

      <Card title="Слои данных">
        <p>
          Контракт домена, HTTP- и mock-адаптеры одного порта, переключение
          провайдера через переменную окружения.
        </p>
        <template #footer>
          <NuxtLink to="/characters">Открыть пример</NuxtLink>
        </template>
      </Card>

      <Card title="Бэкенд">
        <p>
          Эталонный сервис <code>backend/gotemplate</code>: тонкий слой
          сценариев, sqlc, доменные категории ошибок, fail-closed роутер.
        </p>
      </Card>
    </div>
  </section>
</template>

<style lang="scss" scoped>
.home {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-06);

  &__title {
    margin: 0;
  }

  &__lead {
    max-width: 60ch;
    color: var(--text-secondary-color);
    @include typography(p-l);
  }

  &__cards {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: var(--spacing-06);
    margin-top: var(--spacing-06);
  }
}
</style>
