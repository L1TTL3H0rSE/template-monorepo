const frame = document.querySelector("[data-frame]");
if (frame) {
  const states = [
    ...document.querySelectorAll("template[data-state]:not([data-gallery-only])"),
  ];
  const requested = new URLSearchParams(location.search).get("state");
  const template = requested
    ? states.find(({ dataset }) => dataset.state === requested)
    : states[0];
  const example = frame.querySelector("[data-example]");
  if (template) {
    example.append(template.content.cloneNode(true));
  } else {
    example.setAttribute("role", "alert");
    example.textContent = "Неизвестное состояние компонента.";
  }
}

for (const sample of document.querySelectorAll(".sample")) {
  const byId = (id) => sample.querySelector("#" + CSS.escape(id));
  for (const button of sample.querySelectorAll("[data-open-dialog]")) {
    const dialog = byId(button.dataset.openDialog);
    button.addEventListener("click", () => dialog.showModal());
    dialog.addEventListener("click", (event) => {
      if (event.target !== dialog || dialog.hasAttribute("data-persistent-backdrop")) {
        return;
      }
      const { left, right, top, bottom } = dialog.getBoundingClientRect();
      if (
        event.clientX < left || event.clientX > right ||
        event.clientY < top || event.clientY > bottom
      ) {
        dialog.close();
      }
    });
    dialog.addEventListener("close", () => button.focus());
    if (frame && dialog.hasAttribute("data-start-open")) {
      dialog.showModal();
    }
  }
  for (const field of sample.querySelectorAll("[data-clear-error]")) {
    field.addEventListener("input", () => {
      const errorId = field.dataset.clearError;
      const descriptions = field.getAttribute("aria-describedby").split(/\s+/u)
        .filter((id) => id !== errorId);
      field.closest(".text-field").removeAttribute("invalid");
      field.removeAttribute("aria-invalid");
      field.setAttribute("aria-describedby", descriptions.join(" "));
      byId(errorId).hidden = true;
    }, { once: true });
  }
  for (const image of sample.querySelectorAll("[data-avatar-image]")) {
    const fallback = () => {
      image.nextElementSibling.hidden = false;
      image.remove();
    };
    if (image.complete && !image.naturalWidth) {
      fallback();
    } else {
      image.addEventListener("error", fallback, { once: true });
    }
  }
  for (const button of sample.querySelectorAll("[data-async-save]")) {
    button.addEventListener("click", () => {
      if (button.hasAttribute("aria-busy")) {
        return;
      }
      button.setAttribute("is-loading", "");
      button.setAttribute("aria-busy", "true");
      const loader = document.createElement("span");
      loader.className = "button__loader";
      loader.setAttribute("aria-hidden", "true");
      button.append(loader);
      setTimeout(() => {
        loader.remove();
        button.removeAttribute("aria-busy");
        button.removeAttribute("is-loading");
      }, 1500);
    });
  }
  for (const button of sample.querySelectorAll("[data-count-action]")) {
    let count = 0;
    const status = sample.querySelector("[role=status]");
    button.addEventListener("click", () => {
      count++;
      status.textContent = "Выполнено: " + count;
    });
  }
}
