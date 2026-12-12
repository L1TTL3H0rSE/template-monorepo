import { Worker } from "node:worker_threads";

const maxWorkers = 4;
let active = 0;

export async function readInWorker(
  module: URL,
  workerData: unknown,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  if (active >= maxWorkers) {
    throw new Error("Каталог занят. Повторите запрос после завершения чтения.");
  }
  // --input-type относится к запуску родителя из stdin. У воркера собственный
  // входной файл с расширением, поэтому родительский формат ему мешает.
  const execArgv = process.execArgv.filter(
    (arg, index, args) =>
      arg !== "--input-type" &&
      !arg.startsWith("--input-type=") &&
      args[index - 1] !== "--input-type",
  );
  const worker = new Worker(module, {
    workerData,
    stdout: true,
    ...(execArgv.length !== process.execArgv.length ? { execArgv } : {}),
  });
  active++;
  try {
    // Вывод пользовательских дескрипторов не должен попадать в JSON-RPC stdout.
    worker.stdout.pipe(process.stderr, { end: false });
    return await new Promise<object>((resolve, reject) => {
      const cancel = () => reject(signal.reason);
      signal.addEventListener("abort", cancel, { once: true });
      worker.once("message", resolve);
      worker.once("error", reject);
      worker.once("exit", (code) => {
        signal.removeEventListener("abort", cancel);
        reject(new Error("Чтение каталога завершилось без ответа: " + code));
      });
    });
  } finally {
    // В *.frames.ts может остаться таймер даже после успешного ответа.
    try {
      await worker.terminate();
    } finally {
      active--;
    }
  }
}
