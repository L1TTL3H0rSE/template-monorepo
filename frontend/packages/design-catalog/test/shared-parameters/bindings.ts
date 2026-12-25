// HTML-сторона протокола PlaygroundPreview. Разметка сама называет поля:
// data-text меняет текст, data-show — видимость, data-attrs — признаки.
// Значения проверяет родитель по контракту компонента. Здесь они попадают
// только в текст и в перечисленные признаки, поэтому разметкой не становятся.
const channel = new URLSearchParams(location.search).get("channel");
const flags = /^(?:disabled|is-loading|aria-[a-z]+)$/u;
let generation = 0;

function bound(kind: "text" | "show" | "attrs") {
  return [...document.querySelectorAll<HTMLElement>("[data-" + kind + "]")].map(
    (element) => [element, element.dataset[kind]!] as const,
  );
}

function apply(values: Record<string, unknown>) {
  for (const [element, field] of bound("text")) {
    element.textContent = String(values[field] ?? "");
  }
  for (const [element, field] of bound("show")) {
    element.hidden = !values[field];
  }
  for (const [element, pairs] of bound("attrs")) {
    for (const pair of pairs.split(" ")) {
      const [name = "", field = ""] = pair.split(":");
      if (!flags.test(name)) {
        continue;
      }
      if (values[field]) {
        element.setAttribute(name, "true");
      } else {
        element.removeAttribute(name);
      }
    }
  }
}

// Без канала страница открыта сама по себе и показывает пример из разметки.
if (channel) {
  window.addEventListener("message", ({ source, origin, data }) => {
    if (
      source !== window.parent ||
      origin !== location.origin ||
      data?.channel !== channel ||
      data.type !== "values" ||
      data.generation <= generation
    ) {
      return;
    }
    generation = data.generation;
    apply(data.cells[0].values);
  });
  window.parent.postMessage({ channel, type: "ready" }, location.origin);
}
