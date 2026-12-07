import { sections } from "./design/sections.ts";
import { navigation } from "./navigation.ts";

export default {
  id: "web",
  title: "Starter",
  sections,
  shell: {
    component: "app/components/AppShell.vue",
    styles: "app/components/app-shell.scss",
    navigation,
  },
};
