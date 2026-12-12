import { frameId } from "../model.ts";
import { stableStateId, type CatalogState } from "./states.ts";

export function coverage(state: CatalogState) {
  const { item, file, artifact } = state;
  const key = state.values.join("/");
  const id = frameId(file);
  const html = id ? artifact : file;
  const refs = item.figma?.[key] ?? [];
  const source = refs.find((ref) => ref.approval)?.approval?.source;
  const version = html && item.referenceVersions?.[html];
  const purpose =
    item.purpose === "documentation"
      ? "documentation"
      : id
        ? "implementation"
        : "prototype";
  return {
    id: id ?? file,
    stableId: stableStateId(state),
    purpose,
    referencePublished: !!html && !!item.published?.[key],
    paired: !!id && !!html,
    vue: !!id,
    html,
    version,
    published: item.published?.[key] ?? false,
    fixture: item.artifactFixture,
    scenarios: item.scenarios?.[key]?.map((s) => s.id) ?? [],
    variants: item.artifactTargets?.[key]?.map((t) => t.id) ?? [],
    snapshots: refs.filter((ref) => ref.snapshot).length,
    design:
      source === "html" && !html
        ? "Источник недоступен"
        : source === "figma"
          ? "Принят Figma"
          : source === "html"
            ? "Принят HTML"
            : refs.length
              ? "Ожидает подтверждения"
              : version
                ? "Версия HTML"
                : html
                  ? "HTML"
                  : "Нет макета",
  };
}
