import { describe, expect, it } from "vitest";

import { useFormState } from "../src/forms/useFormState";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

describe("useFormState", () => {
  it("отслеживает изменения относительно исходных значений", () => {
    const form = useFormState({ name: "Эйра" });

    expect(form.isDirty.value).toBe(false);

    form.values.name = "Каспиан";

    expect(form.isDirty.value).toBe(true);
  });

  // Двойной клик по «Сохранить» не должен создавать две сущности.
  it("не запускает повторную отправку во время первой", async () => {
    const form = useFormState({ name: "Эйра" });
    let calls = 0;

    const handler = async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
    };

    const first = form.submit(handler);
    const second = await form.submit(handler);
    await first;

    expect(calls).toBe(1);
    expect(second).toBe(false);
  });

  it("очищает ошибки перед новой отправкой", async () => {
    const form = useFormState({ name: "" });
    form.setErrors({ name: "Обязательное поле" });

    await form.submit(async () => {});

    expect(form.errors.name).toBeUndefined();
  });

  it("после успешной отправки форма перестаёт быть dirty", async () => {
    const form = useFormState({ name: "Эйра" });
    form.values.name = "Каспиан";

    await form.submit(async () => {});

    expect(form.isDirty.value).toBe(false);
  });

  it("reset возвращает исходные значения", () => {
    const form = useFormState({ name: "Эйра" });
    form.values.name = "Каспиан";

    form.reset();

    expect(form.values.name).toBe("Эйра");
    expect(form.isDirty.value).toBe(false);
  });

  it("сброс сохраняет типы и наличие ключей", () => {
    const file = new File(["a"], "draft.txt", { lastModified: 1 });
    const date = new Date("2026-01-01");
    const form = useFormState({
      file,
      fields: [date],
      optional: undefined,
    } as {
      file: File;
      fields: Date[];
      optional?: string;
      added?: string;
    });

    expect(form.isDirty.value).toBe(false);
    form.values.fields[0] = new Date("2026-02-01");
    expect(form.isDirty.value).toBe(true);
    form.values.fields[0] = new Date(date);
    expect(form.isDirty.value).toBe(false);
    form.values.file = new File(["b"], file.name, { lastModified: 1 });
    expect(form.isDirty.value).toBe(true);
    form.values.file = file;
    expect(form.isDirty.value).toBe(false);
    delete form.values.optional;
    expect(form.isDirty.value).toBe(true);
    form.values.added = "лишнее поле";

    form.reset();

    expect(form.values.file).toBe(file);
    expect(form.values.fields[0]).toEqual(date);
    expect(form.values.fields[0]).not.toBe(date);
    expect(Object.hasOwn(form.values, "optional")).toBe(true);
    expect(Object.hasOwn(form.values, "added")).toBe(false);
    expect(form.isDirty.value).toBe(false);
  });

  it("после отправки сравнивает с отправленным снимком, сохраняя новые правки", async () => {
    const form = useFormState({ nested: { name: "Эйра" } });
    form.values.nested.name = "Каспиан";
    const done = deferred();
    const request = form.submit(async (submitted) => {
      await done.promise;
      expect(submitted.nested.name).toBe("Каспиан");
    });

    form.values.nested.name = "Лира";
    done.resolve();
    expect(await request).toBe(true);
    expect(form.values.nested.name).toBe("Лира");
    expect(form.isDirty.value).toBe(true);

    form.reset();
    expect(form.values.nested.name).toBe("Каспиан");
    expect(form.isDirty.value).toBe(false);
  });

  it("reset с новыми данными заменяет точку отсчёта", async () => {
    const form = useFormState<{ name: string; optional?: string }>({
      name: "Эйра",
      optional: "Черновик",
    });
    const done = deferred();
    const request = form.submit(() => done.promise);
    form.reset({ name: "Каспиан" });

    done.resolve();
    await request;
    expect(form.values).toStrictEqual({ name: "Каспиан" });
    expect(form.isDirty.value).toBe(false);
  });
});
