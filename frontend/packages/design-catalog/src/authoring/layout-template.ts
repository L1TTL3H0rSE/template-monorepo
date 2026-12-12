// Изолированный пример взаимодействия. Любые изменения данных живут до перезагрузки.
function mountSample(root: HTMLElement) {
  function element<T extends HTMLElement>(selector: string) {
    return root.querySelector<T>(selector)!;
  }
  const input = element<HTMLInputElement>("[data-search]");
  const table = element<HTMLTableElement>("table");
  const status = element<HTMLElement>("[role=status]");
  const editor = root.querySelector<HTMLFormElement>("form");
  const panel = root.querySelector<HTMLDialogElement>("dialog");
  const field = element<HTMLInputElement>("[name=title]");
  const rows = [...table.rows].slice(1);
  const inline = editor && !panel ? document.createElement("tr") : undefined;
  if (inline && editor) {
    const cell = inline.insertCell();
    cell.colSpan = 2;
    cell.append(editor);
  }
  let current = rows[0]!;
  let trigger: HTMLButtonElement | undefined;

  function filter() {
    const term = input.value.toLocaleLowerCase("ru").trim();
    for (const row of rows) {
      row.hidden =
        !row.cells[0]!.textContent.toLocaleLowerCase("ru").includes(term);
    }
    const count = rows.filter((row) => !row.hidden).length;
    status.textContent = count
      ? "Найдено записей — " + count
      : "Совпадений нет. Измените запрос.";
    table.hidden = count === 0;
    if (inline) {
      inline.hidden = current.hidden;
    }
  }
  function close() {
    panel?.close();
    inline?.remove();
    if (editor) {
      editor.hidden = true;
    }
    filter();
    if (trigger && !trigger.closest("tr")?.hidden) {
      trigger.focus();
    } else {
      input.focus();
    }
  }

  input.addEventListener("input", filter);
  for (const row of rows) {
    const button = row.querySelector("button");
    if (!button || !editor) {
      continue;
    }
    button.addEventListener("click", () => {
      current = row;
      trigger = button;
      if (inline) {
        inline.hidden = false;
        row.after(inline);
      }
      field.value = row.cells[0]!.textContent.trim();
      editor.hidden = false;
      panel?.showModal();
      field.focus({ preventScroll: true });
    });
  }
  editor?.addEventListener("submit", (event) => {
    event.preventDefault();
    current.cells[0]!.textContent = field.value.trim();
    close();
  });
  editor?.querySelector("[data-cancel]")?.addEventListener("click", close);
  editor?.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  });
  filter();
  // На доске сразу видно расположение редактора в каждом из вариантов.
  if (root === document.querySelector("[data-directory]")) {
    rows[0]?.querySelector("button")?.click();
  }
}

document.addEventListener(
  "DOMContentLoaded",
  () => {
    document
      .querySelectorAll<HTMLElement>("[data-directory]")
      .forEach(mountSample);
  },
  { once: true },
);
