import type { CatalogSection } from "./model.ts";
import type { Navigation } from "./navigation.ts";
import type { ViewportSettings } from "./viewports.ts";

export interface DesignConfig<Name extends string = string> {
  viewports?: ViewportSettings<Name>;
  id: string;
  title: string;
  sections?: CatalogSection[];
  shell?: { component: string; styles: string; navigation: Navigation };
}

export function standardSections(): CatalogSection[] {
  return [
    { id: "screens", title: "Экраны", items: [] },
    { id: "components", title: "Компоненты", items: [] },
    {
      id: "tokens",
      title: "Токены",
      links: [
        { title: "Образцы для HTML", href: "design-system/components.html" },
      ],
      items: [],
    },
    { id: "prototypes", title: "Прототипы", items: [] },
  ];
}

export function projectSections(config: DesignConfig) {
  const custom = config.sections ?? [];
  const sections = standardSections().map(
    (section) => custom.find(({ id }) => id === section.id) ?? section,
  );
  for (const section of custom) {
    if (!sections.some(({ id }) => id === section.id)) {
      sections.push(section);
    }
  }
  return sections;
}
