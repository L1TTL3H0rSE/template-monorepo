const dialog = document.querySelector("dialog");
const form = dialog.querySelector("form");
const nameInput = document.querySelector("#name");
const error = document.querySelector("#name-error");
const search = document.querySelector("#search");
const records = document.querySelector("#records");
const names = [];
const open = document.querySelector("#open");

function showError(message) {
  const invalid = Boolean(message);
  nameInput.closest(".text-field").toggleAttribute("invalid", invalid);
  if (invalid) {
    nameInput.setAttribute("aria-invalid", "true");
    nameInput.setAttribute("aria-describedby", "name-error");
  } else {
    nameInput.removeAttribute("aria-invalid");
    nameInput.removeAttribute("aria-describedby");
  }
  error.textContent = message;
  error.hidden = !invalid;
}

function renderList() {
  const query = search.value.trim().toLowerCase();
  const matches = names.filter((name) => query.length < 2 || name.toLowerCase().includes(query));
  records.replaceChildren(...matches.map((name) => {
    const row = document.createElement("li");
    row.textContent = name;
    return row;
  }));
  records.hidden = !matches.length;
  document.querySelector("#empty").hidden = Boolean(matches.length);
}

search.addEventListener("input", renderList);
nameInput.addEventListener("input", () => showError(""));
open.addEventListener("click", () => {
  form.reset();
  showError("");
  dialog.showModal();
});
function closeDialog() {
  dialog.close();
  open.focus();
}

dialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  closeDialog();
});
dialog.addEventListener("click", (event) => {
  const { left, right, top, bottom } = dialog.getBoundingClientRect();
  if (event.target === dialog && (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom)) {
    closeDialog();
  }
});
document.querySelector("#close").addEventListener("click", closeDialog);
document.querySelector("#cancel").addEventListener("click", closeDialog);
form.addEventListener("submit", (event) => {
  event.preventDefault();
  const name = nameInput.value.trim();
  if (name.length < 2 || name.length > 60) {
    showError(name.length < 2 ? "Минимум 2 символа" : "Максимум 60 символов");
    nameInput.focus();
    return;
  }
  names.unshift(name);
  renderList();
  closeDialog();
});
dialog.showModal();
