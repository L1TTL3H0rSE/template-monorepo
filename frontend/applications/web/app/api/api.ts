import { ApiClient } from "@starter/api/core";
import { hasInjectionContext, inject, type InjectionKey } from "vue";

import { HttpCharacterAdapter } from "~/adapters/http/character-adapter";
import { MockCharacterAdapter } from "~/adapters/mock/character-adapter";
import type { WebApi } from "~/contracts/character";

export const apiPort: InjectionKey<WebApi> = Symbol("api-port");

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
  const provided =
    import.meta.dev && hasInjectionContext() && inject(apiPort, undefined);
  if (provided) {
    return provided;
  }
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
