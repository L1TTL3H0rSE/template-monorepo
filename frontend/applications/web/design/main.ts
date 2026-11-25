import "@starter/components/styles";
import { createApp } from "vue";

import Frame from "./Frame.vue";
import FrameLink from "./FrameLink.vue";

const root = document.querySelector<HTMLElement>("#frame")!;
const app = createApp(Frame, {
  group: root.dataset.group!,
  state: root.dataset.state!,
});
app.component("NuxtLink", FrameLink);
app.mount(root);
