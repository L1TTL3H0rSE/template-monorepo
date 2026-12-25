import { createApp, h, Suspense } from "vue";

import SharedParameters from "./SharedParameters.vue";

createApp(() =>
  h(Suspense, null, { default: () => h(SharedParameters) }),
).mount("#probe");
