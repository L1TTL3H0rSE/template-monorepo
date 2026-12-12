import { frameId, type CatalogSection } from "../model.ts";

export function catalogStates(sections: CatalogSection[]) {
  return sections.flatMap((section) =>
    section.items.flatMap((item) =>
      Object.entries(item.frames).map(([key, file]) => {
        const values = key ? key.split("/") : [];
        const labels = item.controls.map(
          (control, index) =>
            control.options.find((option) => option.id === values[index])!
              .label,
        );
        const context = labels.length
          ? section.title + " · " + item.title
          : section.title;
        const title = labels.join(" · ") || item.title;
        return {
          section,
          item,
          values,
          file,
          artifact: item.artifacts?.[key],
          legacyArtifact: item.legacyArtifacts?.[key],
          context,
          title,
          terms: [context, title, file].join(" ").toLowerCase(),
        };
      }),
    ),
  );
}

export type CatalogState = ReturnType<typeof catalogStates>[number];

export function stableStateId(
  state: Pick<CatalogState, "item" | "file" | "values">,
) {
  const { item, file, values } = state;
  const frame = frameId(file);
  if (frame) {
    return frame;
  }
  // У опубликованного HTML есть имя артефакта и ключ состояния. У локального
  // черновика до публикации доступен только его путь.
  return item.id.startsWith("published/")
    ? item.id + "/" + (values.join("/") || "default")
    : file;
}
