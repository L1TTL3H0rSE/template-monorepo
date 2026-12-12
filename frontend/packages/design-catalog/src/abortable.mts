// Playwright не принимает AbortSignal для всех операций. Владелец страницы
// закрывает её в finally, в том числе когда клиент перестал ждать ответа.
export async function abortable<T>(
  signal: AbortSignal,
  start: () => Promise<T>,
) {
  signal.throwIfAborted();
  let cancel: () => void;
  const promise = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener("abort", cancel, { once: true });
  });
  try {
    return await Promise.race([start(), promise]);
  } finally {
    signal.removeEventListener("abort", cancel!);
  }
}
