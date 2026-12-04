import { install } from "virtual:design-project";
import { createApp } from "vue";

import Frame from "./Frame.vue";
const app = createApp(Frame);
install(app);
app.mount("#frame");
