<script lang="ts" setup>
import { Card } from "@starter/components";

import AppLink from "../ui/AppLink.vue";
import { useDesignMarkers } from "../ui/designMarker";

const { vDesignFrame } = useDesignMarkers();
</script>

<template>
  <section
    v-design-frame:screen="{ frame: 'screens/home/default' }"
    class="home"
  >
    <h1 class="home__title">Шаблон проекта</h1>
    <p class="home__lead">
      Go-бэкенд, pnpm-workspace, дизайн-система с OpenDesign и Nuxt-приложение.
      Паттерны разобраны в каталоге <code>docs/</code>.
    </p>

    <div class="home__cards">
      <Card
        v-design-frame="{
          frame: 'components/card/elevated',
          element: 'design-system-card',
        }"
        title="Дизайн-система"
      >
        <p>
          Токены, BEM с модификаторами-атрибутами и витрина OpenDesign в
          <code>frontend/opendesign</code>.
        </p>
      </Card>

      <Card title="Слои данных">
        <p>
          Контракт домена, HTTP- и mock-адаптеры одного порта, переключение
          провайдера через переменную окружения.
        </p>
        <template #footer>
          <AppLink to="/characters">Открыть пример</AppLink>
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
