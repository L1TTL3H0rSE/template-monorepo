const heading = document.querySelector("#character-name");
const initials = document.querySelector("#initials");
const rename = document.querySelector("#rename");
const editor = document.querySelector("#editor");
const form = editor.querySelector("form");
const input = document.querySelector("#name");
const error = document.querySelector("#name-error");
const notice = document.querySelector("#notice");
const cancel = document.querySelector("#cancel");
const save = form.querySelector('button[type="submit"]');
const takenName = "Аргус Филч";
const takenNameMessage = "Это имя уже занято. Введите другое.";
let saving = false;

function setSaving(value) {
  saving = value;
  input.disabled = value;
  save.disabled = value;
  cancel.disabled = value;
  save.toggleAttribute("is-loading", value);
  if (value) {
    save.setAttribute("aria-busy", "true");
  } else {
    save.removeAttribute("aria-busy");
  }
  save.querySelector(".button__loader").hidden = !value;
}

function showError(message) {
  const invalid = Boolean(message);
  input.closest(".text-field").toggleAttribute("invalid", invalid);
  if (invalid) {
    input.setAttribute("aria-invalid", "true");
  } else {
    input.removeAttribute("aria-invalid");
  }
  input.setAttribute("aria-describedby", invalid ? "name-instruction name-error" : "name-instruction");
  error.hidden = !invalid;
  error.textContent = message;
}

function openEditor(focus) {
  notice.textContent = "";
  input.value = heading.textContent;
  showError("");
  editor.hidden = false;
  if (focus) {
    input.focus();
    input.select();
  }
  rename.hidden = true;
}

function closeEditor() {
  editor.hidden = true;
  rename.hidden = false;
  rename.focus();
}

rename.addEventListener("click", () => openEditor(true));
cancel.addEventListener("click", closeEditor);

editor.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !event.isComposing && !saving) {
    event.preventDefault();
    closeEditor();
  }
});

input.addEventListener("input", () => showError(""));

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (saving) {
    return;
  }
  // shortcut: HTML повторяет правила useCharacterForm. При переносе в Vue используем композабл.
  const name = input.value.trim();
  if (name.length < 2 || name.length > 60) {
    showError(name.length < 2 ? "Минимум 2 символа" : "Максимум 60 символов");
    input.focus();
    return;
  }
  showError("");
  setSaving(true);
  try {
    await new Promise((resolve) => setTimeout(resolve, 250));
  } finally {
    setSaving(false);
  }
  if (name === takenName && heading.textContent !== name) {
    showError(takenNameMessage);
    input.focus();
    return;
  }
  heading.textContent = name;
  initials.textContent = name.split(/\s+/).slice(0, 2)
    .map((part) => Array.from(part)[0].toUpperCase()).join("");
  closeEditor();
  notice.textContent = "Имя сохранено";
});

const loader = document.createElement("span");
loader.className = "button__loader";
loader.setAttribute("aria-hidden", "true");
loader.hidden = true;
save.append(loader);

const { state } = document.body.dataset;
if (state !== "view") {
  openEditor(false);
  if (state === "invalid") {
    input.value = "";
    showError("Минимум 2 символа");
  }
  if (state === "invalid-long") {
    input.value = "А".repeat(61);
    showError("Максимум 60 символов");
  }
  if (state === "name-taken") {
    input.value = takenName;
    showError(takenNameMessage);
  }
  if (state === "saving") {
    setSaving(true);
  }
}
