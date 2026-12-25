<script setup lang="ts">
// Проба из P0 плана OpenDesign: одна настройка меняет HTML и Vue.
// В витрину не подключена, чтобы не менять интерфейс до замеров P1.
import { computed, reactive, ref } from "vue";

import PlaygroundPreview from "../../src/catalog/PlaygroundPreview.vue";
import {
  playgroundBaseline,
  playgroundContract,
  validatePlayground,
} from "../../src/playground";

const root = new URL(import.meta.env.BASE_URL, location.href);
const contract = await playgroundContract(
  new URL("__design__/design-system/catalog.json", root),
  "Button",
);
if (!contract) {
  throw new Error("Описание Button не найдено.");
}

const example = { label: "Действие", loading: false, disabled: false };
const button = reactive({ ...example });

const cells = computed(() => [
  {
    id: "button",
    slots: {},
    values: {
      ...playgroundBaseline(contract, { props: example }).values,
      ...validatePlayground(contract, button).values,
    },
  },
]);
const buttonSources = {
  html: new URL("./button.html", import.meta.url).href,
  vue: new URL("frame.html?frame=components/button/primary", root).href,
};

// Экран уже читает фикстуру из адреса с обеих сторон. Проба только собирает её
// из понятных полей и не отправляет, пока поля противоречат друг другу.
// Экран есть только в демонстрационном приложении шаблона.
const demo = __DESIGN_PROJECT__ === "web";
const caspian = "22222222-2222-2222-2222-222222222222";
const screen = reactive({ page: 1, pages: 1, removal: "" });
const fixture = ref<string>();
const screenError = ref("");

const screenSources = computed(() => {
  const urls = {
    html: new URL(
      "__design__/opendesign-build/pages/prototypes/characters/v2/index.html?state=list",
      root,
    ),
    vue: new URL("frame.html?frame=screens/characters/list", root),
  };
  if (fixture.value) {
    urls.html.searchParams.set("fixture", fixture.value);
    urls.vue.searchParams.set("fixture", fixture.value);
  }
  return { html: urls.html.href, vue: urls.vue.href };
});

function changeScreen() {
  const { page, pages, removal } = screen;
  if (!Number.isInteger(pages) || pages < 1) {
    screenError.value = "Всего страниц: введите целое число от 1.";
    return;
  }
  if (!Number.isInteger(page) || page < 1 || page > pages) {
    screenError.value = "Страница: введите целое число от 1 до " + pages + ".";
    return;
  }
  screenError.value = "";
  fixture.value =
    "characters:" +
    new URLSearchParams({
      page: String(page),
      pages: String(pages),
      row: [caspian, removal].filter(Boolean).join(":"),
    });
}

function resetScreen() {
  Object.assign(screen, { page: 1, pages: 1, removal: "" });
  screenError.value = "";
  fixture.value = undefined;
}
</script>

<template>
  <main>
    <h1>Проба общих параметров</h1>
    <section aria-label="Кнопка">
      <h2>Кнопка</h2>
      <form @submit.prevent @reset.prevent="Object.assign(button, example)">
        <label>Подпись <input v-model="button.label" /></label>
        <label>
          <input v-model="button.loading" type="checkbox" /> Занята
        </label>
        <label>
          <input v-model="button.disabled" type="checkbox" /> Недоступна
        </label>
        <button type="reset">Сбросить</button>
      </form>
      <div class="pair pair--button">
        <PlaygroundPreview
          v-for="(source, side) in buttonSources"
          :key="side"
          :frame-url="source"
          :cells="cells"
          :title="'Кнопка · ' + side"
        />
      </div>
    </section>
    <section v-if="demo" aria-label="Персонажи">
      <h2>Персонажи</h2>
      <form @submit.prevent @change="changeScreen" @reset.prevent="resetScreen">
        <label>
          Страница <input v-model.number="screen.page" type="number" min="1" />
        </label>
        <label>
          Всего страниц
          <input v-model.number="screen.pages" type="number" min="1" />
        </label>
        <label>
          Каспиан Верт
          <select v-model="screen.removal">
            <option value="">Без действия</option>
            <option value="pending">Удаляется</option>
            <option value="error">Не удалось удалить</option>
          </select>
        </label>
        <button type="reset">Сбросить</button>
        <p v-if="screenError" role="alert">{{ screenError }}</p>
      </form>
      <div class="pair pair--screen">
        <iframe
          v-for="(source, side) in screenSources"
          :key="source"
          :src="source"
          :title="'Персонажи · ' + side"
        />
      </div>
    </section>
  </main>
</template>

<style scoped>
main {
  font-family: system-ui, sans-serif;
}
form {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  margin-block-end: 16px;
}
.pair {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
}
.pair iframe {
  inline-size: 390px;
  border: 0;
  outline: 1px solid #ccc;
}
.pair--button iframe {
  block-size: 120px;
}
.pair--screen iframe {
  block-size: 844px;
}
</style>
