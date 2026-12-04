import { install, previewComponents } from "virtual:design-project";
import { createApp } from "vue";

const status = document.querySelector("#status")!;

async function mount() {
  if (!__DESIGN_DEV__) {
    return;
  }
  const file = new URLSearchParams(location.search).get("component") ?? "";
  const select = document.querySelector<HTMLSelectElement>("#component")!;
  for (const path of Object.keys(previewComponents).sort()) {
    const option = new Option(path, path, false, path === file);
    select.add(option);
  }
  if (!file) {
    return;
  }
  if (!Object.hasOwn(previewComponents, file)) {
    status.textContent = "Компонент не найден.";
    return;
  }
  const component = await previewComponents[file]!();
  const definitions = "props" in component ? component.props : undefined;
  const required = Array.isArray(definitions)
    ? []
    : Object.entries(definitions ?? {})
        .filter(
          ([, definition]) =>
            definition !== null &&
            typeof definition === "object" &&
            "required" in definition &&
            definition.required === true,
        )
        .map(([name]) => name);
  if (required.length) {
    status.textContent =
      "Для этого компонента нужен фрейм с данными. Обязательные свойства: " +
      required.join(", ");
    return;
  }
  const app = createApp(component);
  install(app);
  app.mount("#preview");
}

void mount().catch((error: unknown) => {
  status.textContent = String(error);
});
