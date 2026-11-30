const heading = document.querySelector("#character-name");
const initials = document.querySelector("#initials");
const rename = document.querySelector("#rename");
const editor = document.querySelector("#editor");
const form = editor.querySelector("form");
const input = document.querySelector("#name");
const error = document.querySelector("#name-error");
const notice = document.querySelector("#notice");

function showError(message) {
  const invalid = Boolean(message);
  input.closest(".text-field").toggleAttribute("invalid", invalid);
  input.setAttribute("aria-invalid", String(invalid));
  input.setAttribute("aria-describedby", invalid ? "name-hint name-error" : "name-hint");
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
document.querySelector("#cancel").addEventListener("click", closeEditor);

editor.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !event.isComposing) {
    event.preventDefault();
    closeEditor();
  }
});

input.addEventListener("input", () => showError(""));

form.addEventListener("submit", (event) => {
  event.preventDefault();
  // shortcut: HTML повторяет правила useCharacterForm. При переносе в Vue используем композабл.
  const name = input.value.trim();
  if (name.length < 2 || name.length > 60) {
    showError(name.length < 2 ? "Минимум 2 символа" : "Максимум 60 символов");
    input.focus();
    return;
  }
  heading.textContent = name;
  initials.textContent = name.split(/\s+/).slice(0, 2)
    .map((part) => Array.from(part)[0].toUpperCase()).join("");
  closeEditor();
  notice.textContent = "Имя сохранено";
});

if (document.body.dataset.state !== "view") {
  openEditor(false);
  if (document.body.dataset.state === "invalid") {
    input.value = "";
    showError("Минимум 2 символа");
  }
  if (document.body.dataset.state === "invalid-long") {
    input.value = "А".repeat(61);
    showError("Максимум 60 символов");
  }
}
