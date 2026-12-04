const states = {
  queued: {
    badge: "В очереди",
    driver: "Прибытие сохранено на телефоне.",
    dispatcher: "Ожидаем отметку водителя.",
  },
  received: {
    badge: "Доставлено",
    driver: "Получена квитанция доставки.",
    dispatcher: "Водитель прибыл на площадку.",
  },
};

const frame = document.querySelector("main");
const isScreen = frame.dataset.view === "screen";
const badge = document.createElement("span");
badge.className = "badge";
badge.setAttribute("subtle", "");

if (isScreen) {
  frame.innerHTML = `
    <h1 class="type-h-3">Отметка прибытия</h1>
    <div class="roles" aria-live="polite">
      <section>
        <h2 class="type-h-5">Водитель</h2>
        <p id="driver"></p>
      </section>
      <section>
        <h2 class="type-h-5">Диспетчер</h2>
        <p id="dispatcher"></p>
      </section>
    </div>
    <button type="button" class="button" size="medium" color="primary" id="advance"><span class="button__label"></span></button>
  `;
  document.getElementById("driver").before(badge);
} else {
  frame.innerHTML = '<h1 class="type-h-3">Статус доставки</h1>';
  frame.append(badge);
}

function render(state) {
  const data = states[state];
  if (!data) {
    throw new Error(`Неизвестное состояние: ${state}`);
  }

  frame.dataset.state = state;
  badge.textContent = data.badge;
  badge.setAttribute("tone", state === "queued" ? "warning" : "success");

  if (isScreen) {
    document.getElementById("driver").textContent = data.driver;
    document.getElementById("dispatcher").textContent = data.dispatcher;
    const button = document.getElementById("advance");
    button.querySelector(".button__label").textContent = state === "queued" ? "Восстановить связь" : "Повторить сценарий";
    button.onclick = () => render(state === "queued" ? "received" : "queued");
  }
}

render(frame.dataset.state);
