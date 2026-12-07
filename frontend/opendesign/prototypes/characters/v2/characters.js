// Макет работает и с диска. Все данные принадлежат этой вкладке.
const records = [
  { id: "11111111-1111-1111-1111-111111111111", name: "Эйра Полуночная", status: "Опубликован", tone: "success" },
  { id: "22222222-2222-2222-2222-222222222222", name: "Каспиан Верт", status: "Черновик", tone: "warning" },
  { id: "33333333-3333-3333-3333-333333333333", name: "Морвен из Пепельной Гряды", status: "В архиве", tone: "neutral" },
];
const params = new URLSearchParams(location.search);
const scenario = params.get("state") ?? "list";
const dialogModes = ["create-failed", "invalid-long", "invalid", "saving", "create"];
const dialogMode = dialogModes.find((mode) => scenario.endsWith("-" + mode));
const list = dialogMode ? scenario.slice(0, -dialogMode.length - 1) : scenario;
const find = (id) => document.getElementById(id);
const search = find("search");
const dialog = find("dialog");
const nameInput = find("name");
const paginated = list.startsWith("paginated");
let page = list === "paginated-middle" || list === "paginated-last" ? 2 : 1;
let removal = list === "remove-error" || list === "removing" ? list : "";
const firstId = records[0].id;
// Ссылка из Nuxt задаёт видимые демонстрационные карточки и их состояния.
const fixture = params.get("fixture");
const snapshot = fixture?.startsWith("characters:")
  ? new URLSearchParams(fixture.slice("characters:".length)) : null;
const snapshotPage = Number(snapshot?.get("page"));
const snapshotPages = Number(snapshot?.get("pages"));
const rowEntries = (snapshot?.getAll("row") ?? []).map(row => row.split(":"));
const snapshotRows = new Map(rowEntries);
const hasSnapshot = Number.isSafeInteger(snapshotPage) && Number.isSafeInteger(snapshotPages)
  && snapshotPage >= 1 && snapshotPage <= snapshotPages && snapshotRows.size === rowEntries.length
  && rowEntries.every(([id, action, ...rest]) => records.some(record => record.id === id)
    && !rest.length && [undefined, "pending", "error"].includes(action));
const pageSize = hasSnapshot ? Math.ceil(records.length / snapshotPages) : list === "paginated-middle" ? 1 : 2;
if (hasSnapshot) page = snapshotPage;
let nextId = 1;
let submitting = false;
if (["empty", "error", "loading"].includes(list)) records.length = 0;
search.value = list === "search-results" ? "Кас" : list === "no-results" ? "Нет совпадений" : "";

function busy(button, value) {
  button.disabled = value;
  button.toggleAttribute("is-loading", value);
  if (value) button.setAttribute("aria-busy", "true");
  else button.removeAttribute("aria-busy");
  button.querySelector(".button__loader").hidden = !value;
}

function renderList() {
  const query = search.value.trim().toLowerCase();
  const matches = records.filter(({ name }) => query.length < 2 || name.toLowerCase().includes(query));
  const total = hasSnapshot ? snapshotPages : paginated ? Math.ceil(matches.length / pageSize) : 1;
  page = Math.max(1, Math.min(page, total));
  const visible = hasSnapshot && page === snapshotPage
    ? [...snapshotRows.keys()].flatMap(id => matches.filter(record => record.id === id))
    : paginated || hasSnapshot ? matches.slice((page - 1) * pageSize, page * pageSize) : matches;
  const message = find("list-message");
  message.textContent = list === "loading" ? "Загружаем…" : list === "error"
    ? "Не удалось загрузить персонажей" : !visible.length ? "Ничего не найдено." : "";
  message.hidden = !message.textContent;
  if (list === "error") message.setAttribute("role", "alert");
  find("cards").hidden = !message.hidden;
  find("cards").replaceChildren(...visible.map(card));
  find("pagination").hidden = total < 2;
  find("page").textContent = page + " / " + total;
  find("previous").disabled = page <= 1;
  find("next").disabled = page >= total;
}
function card(record) {
  const element = find("card").content.firstElementChild.cloneNode(true);
  element.dataset.designElement = "character-card-" + record.id;
  const link = element.querySelector("a");
  link.textContent = record.name;
  if (location.pathname.includes("/opendesign-build/pages/") && !record.id.startsWith("fixture-")) {
    link.href = "../../../opendesign-build/frame.html?" + new URLSearchParams({
      frame: "screens/character-profile/view", fixture: record.id,
    });
  } else {
    link.setAttribute("role", "link");
    link.setAttribute("aria-disabled", "true");
  }
  element.querySelector(".avatar__fallback").textContent = record.name.trim().split(/\s+/u).slice(0, 2).map((word) => word[0].toUpperCase()).join("");
  const badge = element.querySelector(".badge");
  badge.textContent = record.status;
  badge.setAttribute("tone", record.tone);
  const button = element.querySelector("button");
  busy(button, hasSnapshot ? snapshotRows.get(record.id) === "pending" : record.id === firstId && removal === "removing");
  element.querySelector('[role="alert"]').hidden = hasSnapshot
    ? snapshotRows.get(record.id) !== "error" : record.id !== firstId || removal !== "remove-error";
  button.addEventListener("click", async () => {
    busy(button, true);
    await new Promise((resolve) => setTimeout(resolve, 180));
    const index = records.indexOf(record);
    if (index >= 0) records.splice(index, 1);
    if (record.id === firstId) removal = "";
    renderList();
  });
  return element;
}
function fieldError(message) {
  const error = find("name-error");
  error.textContent = message;
  error.hidden = !message;
  find("field").toggleAttribute("invalid", !!message);
  if (message) {
    nameInput.setAttribute("aria-invalid", "true");
    nameInput.setAttribute("aria-describedby", "name-error");
  } else {
    nameInput.removeAttribute("aria-invalid");
    nameInput.removeAttribute("aria-describedby");
  }
}
function closeDialog() {
  dialog.close();
  find("open").focus();
}
find("previous").addEventListener("click", () => { page--; renderList(); });
find("next").addEventListener("click", () => { page++; renderList(); });
search.addEventListener("input", () => { page = 1; renderList(); });
find("open").addEventListener("click", () => { busy(find("submit"), submitting); dialog.showModal(); });
find("close").addEventListener("click", closeDialog);
find("cancel").addEventListener("click", closeDialog);
dialog.addEventListener("cancel", (event) => { event.preventDefault(); closeDialog(); });
dialog.addEventListener("keydown", (event) => {
  if (event.key !== "Tab") return;
  const controls = dialog.querySelectorAll("button:not(:disabled), input:not(:disabled)");
  const first = controls[0];
  const last = controls[controls.length - 1];
  if (event.shiftKey && document.activeElement === first || !event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
});
dialog.addEventListener("click", (event) => {
  if (event.target !== dialog) return;
  const rect = dialog.getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) closeDialog();
});
nameInput.addEventListener("input", () => fieldError(""));
dialog.querySelector("form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = find("submit");
  if (submit.disabled) return;
  find("create-error").hidden = true;
  const name = nameInput.value.trim();
  if (name.length < 2 || name.length > 60) {
    fieldError(name.length < 2 ? "Минимум 2 символа" : "Максимум 60 символов");
    return;
  }
  submitting = true;
  busy(submit, true);
  await new Promise((resolve) => setTimeout(resolve, 180));
  busy(submit, false);
  submitting = false;
  records.unshift({ id: "fixture-" + nextId++, name, status: "Черновик", tone: "warning" });
  nameInput.value = "";
  fieldError("");
  renderList();
  closeDialog();
});

renderList();
if (dialogMode) {
  if (dialogMode === "invalid-long") nameInput.value = "А".repeat(61);
  if (dialogMode === "create-failed" || dialogMode === "saving") nameInput.value = "Ива";
  if (dialogMode === "invalid" || dialogMode === "invalid-long") {
    fieldError(dialogMode === "invalid" ? "Минимум 2 символа" : "Максимум 60 символов");
  }
  find("create-error").hidden = dialogMode !== "create-failed";
  busy(find("submit"), dialogMode === "saving");
  dialog.showModal();
}
