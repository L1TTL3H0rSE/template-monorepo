import { exampleCharacters } from "./characters";
import fixtures from "../../../fixtures/characters.json";

import { CharacterActionError } from "~/contracts/character";
import type {
  Character,
  CharacterApi,
  CharacterDraft,
  CharacterPage,
  CharacterSearch,
  RequestContext,
} from "~/contracts/character";

/**
 * Фикстурная реализация того же порта.
 *
 * Зачем она есть в шаблоне: фронтенд должен разрабатываться и проверяться без
 * поднятого бэкенда, но НЕ ценой второго кода в компонентах. Оба адаптера
 * реализуют один интерфейс, поэтому подмена не видна выше слоя `api`.
 *
 * Задержка имитируется намеренно: без неё состояния загрузки и скелетоны
 * никогда не видны разработчику и ломаются незаметно.
 */
const LATENCY_MS = 250;

function delay<T>(value: T): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), LATENCY_MS));
}

/**
 * Задержка, которую можно отменить.
 *
 * Без этого mock-провайдер прятал бы гонки, существующие с реальным HTTP:
 * фикстура всегда доводила бы устаревший запрос до конца, и latest-request-wins
 * выглядел бы работающим ровно до переключения на настоящий бэкенд.
 */
function abortableDelay<T>(value: T, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(new MockAbortError());
  }

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(value), LATENCY_MS);

    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new MockAbortError());
      },
      { once: true },
    );
  });
}

/**
 * Имя `AbortError` выбрано не случайно: ровно его отдаёт fetch, и его же
 * распознаёт `isCancelled` из `@starter/api/core`. Так вызывающий обрабатывает
 * отмену одинаково для обоих провайдеров.
 */
class MockAbortError extends Error {
  constructor() {
    super("Запрос отменён");
    this.name = "AbortError";
  }
}

export const takenCharacterName = fixtures.renameConflict.input;
export const takenCharacterNameMessage = fixtures.renameConflict.message;

export class MockCharacterAdapter implements CharacterApi {
  private readonly items = exampleCharacters.map((item) => ({ ...item }));

  async search(
    params: CharacterSearch,
    context?: RequestContext,
  ): Promise<CharacterPage> {
    const query = params.query?.trim().toLowerCase();
    const filtered = query
      ? this.items.filter((item) => item.name.toLowerCase().includes(query))
      : this.items;

    // Срез делается здесь, потому что это фикстура. В HTTP-адаптере пагинация
    // остаётся на сервере — см. docs/frontend/api-and-adapters.md.
    return abortableDelay(
      {
        items: filtered.slice(params.offset, params.offset + params.limit),
        total: filtered.length,
      },
      context?.signal,
    );
  }

  async getById(id: string): Promise<Character> {
    const found = this.items.find((item) => item.id === id);
    if (!found) {
      throw new Error(`Персонаж ${id} не найден`);
    }

    return delay(found);
  }

  async create(draft: CharacterDraft): Promise<Character> {
    const created: Character = {
      id: crypto.randomUUID(),
      name: draft.name,
      status: "draft",
      createdAt: new Date(),
    };
    this.items.unshift(created);

    return delay(created);
  }

  async rename(id: string, name: string): Promise<Character> {
    await delay(undefined);
    const index = this.items.findIndex((item) => item.id === id);
    const found = this.items[index];
    if (!found) {
      throw new CharacterActionError("Персонаж больше не доступен.");
    }
    if (name === takenCharacterName && found.name !== name) {
      throw new CharacterActionError(takenCharacterNameMessage, "name");
    }
    const updated = { ...found, name };
    this.items[index] = updated;

    return updated;
  }

  async remove(id: string): Promise<void> {
    const index = this.items.findIndex((item) => item.id === id);
    if (index >= 0) {
      this.items.splice(index, 1);
    }

    await delay(undefined);
  }
}
