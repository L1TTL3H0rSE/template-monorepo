<script setup lang="ts">
import Avatar from "../../src/components/Avatar.vue";

defineProps<{ state: string }>();
const sizes = ["small", "medium", "large"] as const;
const avatarSizes = [...sizes, "huge"] as const;
</script>

<template>
  <div class="samples">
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
</template>
