interface BridgeMessage {
  jsonrpc?: string;
  id?: number | string;
  method?: string;
  result?: { protocolVersion?: string };
}

// В sandbox без allow-forms кнопки формы закрывают окно через API dialog.
document
  .querySelectorAll<HTMLButtonElement>('dialog form[method="dialog"] button')
  .forEach((button) => {
    button.addEventListener("click", (event) => {
      event.preventDefault();
      button.closest("dialog")?.close(button.value);
    });
  });

// Изолированные хосты могут иметь непрозрачный origin. Принимаем ответы только от родительского окна.
const send = (payload: object) =>
  parent.postMessage({ jsonrpc: "2.0", ...payload }, "*");
window.addEventListener(
  "message",
  (event: MessageEvent<BridgeMessage | null>) => {
    const message = event.data;
    if (event.source !== parent || message?.jsonrpc !== "2.0") {
      return;
    }
    if (
      message.id === 1 &&
      message.result?.protocolVersion &&
      !message.method
    ) {
      send({ method: "ui/notifications/initialized" });
      send({
        method: "ui/notifications/size-changed",
        params: { height: document.body.offsetHeight },
      });
    }
    if (
      message.id !== undefined &&
      (message.method === "ui/resource-teardown" || message.method === "ping")
    ) {
      send({ id: message.id, result: {} });
    }
  },
);
if (parent !== window) {
  send({
    id: 1,
    method: "ui/initialize",
    params: {
      protocolVersion: "2026-01-26",
      appInfo: { name: "OpenDesign Modal", version: "1.0.0" },
      appCapabilities: {},
    },
  });
}
