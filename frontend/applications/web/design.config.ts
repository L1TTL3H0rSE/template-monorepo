import type { BreakpointName } from "@starter/components";
import type { DesignConfig } from "@starter/design-catalog/model";

import { sections } from "./design/sections.ts";
import { navigation } from "./navigation.ts";

export default {
  id: "web",
  title: "Starter",
  viewports: {
    profiles: [
      {
        id: "workspace",
        label: "Рабочий стол · плотный",
        theme: "ocean",
        density: "compact",
        device: "desktop",
        locale: "ru-RU",
        timezoneId: "Europe/Moscow",
      },
      {
        id: "reading",
        label: "Крупный текст · 125%",
        device: "mobile",
        textScale: 1.25,
        locale: "ru-RU",
        reducedMotion: "reduce",
      },
    ],
  },
  sections,
  shell: {
    component: "app/components/AppShell.vue",
    styles: "app/components/app-shell.scss",
    navigation,
  },
} satisfies DesignConfig<BreakpointName>;
