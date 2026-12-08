import { catalog, title } from "virtual:design-metadata";
import { createApp } from "vue";

import Catalog from "../src/catalog/Catalog.vue";
import type { CatalogSection } from "../src/model";
import type { Viewports } from "../src/viewports";
declare global {
  interface Window {
    openDesignCatalog?: {
      sections: CatalogSection[];
      viewports: Viewports;
      editable?: boolean;
      feedbackBase?: string;
    };
  }
}
async function mount() {
  document.title = title + " — Витрина интерфейсов";
  const local = __DESIGN_DEV__;
  if (!local) {
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = new URL("./catalog-data.js", document.baseURI).href;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error("Не удалось загрузить каталог"));
      document.head.append(script);
    });
  }
  const data = local ? catalog : window.openDesignCatalog;
  if (!data) {
    throw new Error("Не удалось загрузить состояния");
  }
  createApp(Catalog, {
    sections: data.sections,
    viewports: data.viewports,
    projectRoot: local ? import.meta.env.BASE_URL + "__design__/" : "../",
    initialSearch: "",
    feedbackBase: window.openDesignCatalog?.feedbackBase,
    editorProject: local
      ? (__DESIGN_EDITOR_URL__ ?? undefined)
      : window.openDesignCatalog?.editable
        ? document.baseURI
        : undefined,
  }).mount("#catalog");
}
void mount().catch((err: Error) => {
  document.querySelector("#catalog")!.textContent = err.message;
});
if (import.meta.hot) {
  import.meta.hot.accept("virtual:design-metadata", () => location.reload());
}
