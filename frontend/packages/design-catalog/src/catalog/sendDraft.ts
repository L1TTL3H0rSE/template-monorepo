// Запись и чтение рабочих исходников разрешены только на локальном origin.
// Запрос не должен уйти через редирект, даже если изменился адрес dev-сервера.
export async function sendDraft<Result>(
  input: object,
  signal?: AbortSignal,
): Promise<Result> {
  const base = new URL(import.meta.env.BASE_URL, location.href);
  const response = await fetch(new URL("__design_draft", base), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-opendesign-draft": "1",
    },
    body: JSON.stringify(input),
    credentials: "omit",
    mode: "same-origin",
    redirect: "error",
    signal,
  });
  const result = await response.json();
  if (!response.ok) {
    throw new Error(
      result?.error ?? "Не удалось выполнить действие в рабочей копии.",
    );
  }
  return result;
}
