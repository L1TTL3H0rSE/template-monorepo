import { ApiClient } from "@starter/api/core";

import { HttpCharacterAdapter } from "~/adapters/http/character-adapter";
import { MockCharacterAdapter } from "~/adapters/mock/character-adapter";
import type { WebApi } from "~/contracts/character";

/**
 * Фабрика API приложения — единственное место, где выбирается реализация
 * порта.
 *
 * Выше этой функции слово «mock» не встречается: страница и стор знают только
 * тип `WebApi`. Поэтому смена провайдера — это переменная окружения, а не
 * ветвление в компонентах.
 */
let instance: WebApi | undefined;

export function useApi(): WebApi {
  if (import.meta.server) {
    return createApi();
  }
  instance ??= createApi();

  return instance;
}

function createApi(): WebApi {
  const config = useRuntimeConfig();

  if (config.public.apiProvider === "mock") {
    return { characters: new MockCharacterAdapter() };
  }

  const client = new ApiClient(
    new URL(config.public.apiBaseUrl, useRequestURL().origin).href,
  );

  return { characters: new HttpCharacterAdapter(client) };
}
