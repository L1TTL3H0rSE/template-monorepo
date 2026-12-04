<script lang="ts" setup>
import AppLink from "./AppLink.vue";

const links = [
  { to: "/", label: "Главная" },
  { to: "/characters", label: "Персонажи" },
];
</script>

<template>
  <div class="layout">
    <header class="layout__header">
      <div class="container layout__header-inner">
        <AppLink class="layout__brand" to="/">Starter</AppLink>
        <nav class="layout__nav">
          <AppLink
            v-for="link in links"
            :key="link.to"
            class="layout__link"
            :to="link.to"
          >
            {{ link.label }}
          </AppLink>
        </nav>
      </div>
    </header>

    <main class="layout__main container">
      <slot />
    </main>

    <footer class="layout__footer">
      <div class="container">
        <small>Шаблон проекта. Замените содержимое на своё.</small>
      </div>
    </footer>
  </div>
</template>

<style lang="scss" scoped src="./app-shell.scss"></style>
