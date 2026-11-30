(() => {
  const dataScript = document.getElementById("catalog-data");
  const catalog = window.openDesignCatalog ?? (dataScript && JSON.parse(dataScript.textContent));
  if (!catalog) return;
  const projectRoot = document.body.dataset.projectRoot ?? "";
  document.getElementById("catalog").innerHTML = `
      <header class="catalog-header">
        <div class="catalog-header__mark" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none"><rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 10h16m-10 0v9"/></svg>
        </div>
        <h1>Витрина интерфейсов</h1>
        <search class="catalog-search">
          <input id="state-search" type="search" placeholder="Поиск по состояниям" aria-label="Поиск по состояниям" autocomplete="off" aria-controls="state-results">
          <div class="catalog-search__results" hidden>
            <p role="status" id="search-status"></p>
            <div id="state-results"></div>
          </div>
        </search>
      </header>

      <nav class="sections" id="catalog-sections" aria-label="Разделы витрины"></nav>

      <div class="workspace">
        <nav class="library" aria-labelledby="library-title">
          <h2 id="library-title">Экраны</h2>
          <div id="catalog-items"></div>
        </nav>

        <section class="detail" aria-labelledby="frame-title">
          <header class="detail__header">
            <div>
              <h2 id="frame-title">Персонажи</h2>
              <p id="frame-description"></p>
            </div>
            <a class="open-frame" id="frame-link">Открыть фрейм</a>
          </header>

          <div class="detail__controls" id="frame-controls" hidden></div>
          <div class="preview">
            <div class="preview__bar"><span class="preview__indicator" aria-hidden="true"></span>Предпросмотр</div>
            <div class="preview__surface">
              <iframe id="frame-preview" title="Предпросмотр фрейма"></iframe>
            </div>
          </div>
        </section>
      </div>
  `;
  const sections = document.getElementById("catalog-sections");
  const items = document.getElementById("catalog-items");
  const controls = document.getElementById("frame-controls");
  const preview = document.getElementById("frame-preview");
  const frameLink = document.getElementById("frame-link");
  const search = document.getElementById("state-search");
  const results = document.getElementById("state-results");
  const searchPanel = results.parentElement;

  const sectionIcons = {
    screens: '<rect x="3" y="4" width="14" height="10" rx="1.5"/><path d="M7 17h6m-3-3v3"/>',
    components: '<path d="m10 2 8 8-8 8-8-8 8-8Z"/><path d="M2 10h16M10 2v16"/>',
    tokens: '<circle cx="7" cy="7" r="3"/><circle cx="13" cy="7" r="3"/><circle cx="10" cy="13" r="3"/>',
    prototypes: '<rect x="3" y="3" width="14" height="14" rx="2"/><path d="m8 7 5 3-5 3V7Z"/>',
  };

  let activeSection;
  let activeItem;

  const states = catalog.sections.flatMap(section => section.items.flatMap(item =>
    Object.entries(item.frames).map(([key, file]) => {
      const values = key ? key.split("/") : [];
      const labels = item.controls.map((control, index) =>
        control.options.find(option => option.id === values[index]).label,
      );
      const context = labels.length ? section.title + " · " + item.title : section.title;
      const title = labels.join(" · ") || item.title;
      return { section, item, values, context, title, terms: [context, title, file].join(" ").toLowerCase() };
    }),
  ));

  function showResults() {
    const query = search.value.trim().toLowerCase();
    searchPanel.hidden = !query;
    if (!query) return;
    const words = query.split(/\s+/);
    const matches = states.filter(state => words.every(word => state.terms.includes(word)));
    results.replaceChildren(...matches.map(({ section, item, values, context, title }) => {
      const button = document.createElement("button");
      button.type = "button";
      const caption = document.createElement("small");
      caption.textContent = context;
      button.append(caption, title);
      // Сохраняем фокус до click в браузерах, где нажатие не фокусирует кнопку.
      button.addEventListener("mousedown", event => event.preventDefault());
      button.addEventListener("click", () => {
        search.value = "";
        searchPanel.hidden = true;
        render(section, item, values);
        frameLink.focus();
      });
      return button;
    }));
    results.scrollTop = 0;
    document.getElementById("search-status").textContent = matches.length
      ? "Найдено состояний: " + matches.length
      : "Состояний не найдено";
  }

  search.addEventListener("input", showResults);
  search.addEventListener("focus", showResults);
  const searchBox = search.closest("search");
  searchBox.addEventListener("focusout", event => {
    if (!event.currentTarget.contains(event.relatedTarget)) searchPanel.hidden = true;
  });
  searchBox.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault();
      search.value = "";
      search.focus();
      searchPanel.hidden = true;
    } else if (event.key === "Enter" && event.target === search && !searchPanel.hidden) {
      event.preventDefault();
      results.firstElementChild?.click();
    } else if (event.key === "ArrowDown" && !searchPanel.hidden) {
      event.preventDefault();
      const next = event.target === search ? results.firstElementChild : event.target.nextElementSibling;
      next?.focus();
    } else if (event.key === "ArrowUp" && results.contains(event.target)) {
      event.preventDefault();
      (event.target.previousElementSibling ?? search).focus();
    }
  });

  function createButton(label, selected, select, icon) {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-pressed", String(selected));
    if (icon) {
      button.innerHTML = '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true">' + icon + "</svg>";
    }
    button.append(label);
    button.addEventListener("click", select);
    return button;
  }

  function drawNavigation(section, item) {
    if (activeSection !== section) {
      const focused = [...sections.children].indexOf(document.activeElement);
      sections.replaceChildren(...catalog.sections.map((entry) =>
        createButton(entry.title, entry === section, () => render(entry, entry.items[0]), sectionIcons[entry.id]),
      ));
      sections.children[focused]?.focus({ preventScroll: true });
      document.getElementById("library-title").textContent = section.title;
    }

    const focused = [...items.children].indexOf(document.activeElement);
    const buttons = section.items.map((entry) =>
      createButton(entry.title, entry === item, () => render(section, entry)),
    );
    const links = (section.links ?? []).map(({ title, href }) => {
      const link = document.createElement("a");
      link.textContent = title;
      link.href = projectRoot + href;
      return link;
    });
    items.replaceChildren(...buttons, ...links);
    items.children[focused]?.focus({ preventScroll: true });
  }

  function drawControls(section, item) {
    controls.hidden = item.controls.length === 0;
    controls.replaceChildren(...item.controls.map((control) => {
      const label = document.createElement("label");
      const select = document.createElement("select");
      for (const option of control.options) {
        select.add(new Option(option.label, option.id));
      }
      select.addEventListener("change", () => {
        const values = [...controls.querySelectorAll("select")].map((field) => field.value);
        render(section, item, values);
      });
      label.append(control.label, select);
      return label;
    }));
  }

  function render(section, item, values = item.controls.map(({ options }) => options[0].id)) {
    const frame = item.frames[values.join("/")];
    const target = projectRoot + frame;

    console.assert(frame, "Для выбранного состояния нужен HTML-фрейм.");
    if (activeItem !== item) {
      drawNavigation(section, item);
      drawControls(section, item);
      document.getElementById("frame-title").textContent = item.title;
      document.getElementById("frame-description").textContent = item.description;
      preview.style.maxWidth = item.width + "px";
      preview.style.height = item.height + "px";
      activeSection = section;
      activeItem = item;
    }

    controls.querySelectorAll("select").forEach((field, index) => {
      field.value = values[index];
    });
    if (preview.getAttribute("src") !== target) {
      preview.title = "Предпросмотр — " + item.title;
      preview.src = target;
    }
    frameLink.href = target;
  }

  const firstSection = catalog.sections[0];
  render(firstSection, firstSection.items[0]);
  if (document.body.dataset.search) {
    search.value = document.body.dataset.search;
    search.focus();
    if (searchPanel.hidden) showResults();
  }
})();
