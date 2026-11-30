const dialog = document.querySelector("dialog");
const form = dialog.querySelector("form");
const nameInput = document.querySelector("#name");
const error = document.querySelector("#name-error");
const search = document.querySelector("#search");
const records = document.querySelector("#records");
const names = [];

function showError(invalid) {
  nameInput.closest(".text-field").toggleAttribute("invalid", invalid);
  nameInput.setAttribute("aria-invalid", String(invalid));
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
document.querySelector("#open").addEventListener("click", () => {
  form.reset();
  showError(false);
  dialog.showModal();
});
document.querySelector("#cancel").addEventListener("click", () => dialog.close());
form.addEventListener("submit", (event) => {
  event.preventDefault();
  const name = nameInput.value.trim();
  if (name.length < 2) {
    showError(true);
    nameInput.focus();
    return;
  }
  names.unshift(name);
  renderList();
  dialog.close();
});
dialog.showModal();
