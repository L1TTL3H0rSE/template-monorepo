import { createApp } from "vue";

import Catalog from "./Catalog.vue";
import type { catalog } from "../catalog";

declare global {
  interface Window {
    openDesignCatalog?: typeof catalog & { editable?: boolean };
  }
}

const root = document.getElementById("catalog");
if (root && window.openDesignCatalog) {
  createApp(Catalog, {
    sections: window.openDesignCatalog.sections,
    projectRoot: document.body.dataset.projectRoot ?? "",
    initialSearch: document.body.dataset.search ?? "",
    editorProject: window.openDesignCatalog.editable
      ? document.baseURI
      : undefined,
  }).mount(root);
}
