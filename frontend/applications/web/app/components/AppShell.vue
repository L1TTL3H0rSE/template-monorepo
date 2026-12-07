<script lang="ts" setup>
import { navigation } from "../../navigation";

import AppLink from "#screens/ui/AppLink.vue";
</script>

<template>
  <div class="layout">
    <header class="layout__header">
      <div class="container layout__header-inner">
        <AppLink class="layout__brand" :to="navigation.brand.to">
          {{ navigation.brand.label }}
        </AppLink>
        <nav class="layout__nav">
          <AppLink
            v-for="link in navigation.links"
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
        <small>{{ navigation.footer }}</small>
      </div>
    </footer>
  </div>
</template>

<style lang="scss" scoped src="./app-shell.scss"></style>
