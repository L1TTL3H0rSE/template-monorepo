import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { join, relative, resolve, sep } from "node:path";

import { assertAppId } from "./cli/workspace.mts";
import { lockPublication } from "./revisions.mts";
import { sha256, workspaceProvenance } from "./snapshot.mts";

export class DesignWriteConflict extends Error {
  constructor() {
    super("Исходники или параметры изменились. Подготовьте новый diff.");
  }
}

// База снимается до чтения исходников. Форматирование и выбор маршрута могут
// занять время, поэтому результат операции добавляется в отпечаток отдельно.
export function captureDesignBase(
  root: string,
  app: string,
  files: string[] = [],
) {
  if (app !== "components") {
    assertAppId(app);
  }
  root = realpathSync(root);
  const base = workspaceProvenance(root, app);
  const extra = files.map((file) => {
    const path = resolve(root, file);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (
      !path.startsWith(root + sep) ||
      (stat && (!stat.isFile() || realpathSync(path) !== path))
    ) {
      throw new Error("Исходник вне проекта или ведёт через ссылку: " + file);
    }
    return [relative(root, path), stat ? sha256(readFileSync(path)) : null];
  });
  return (payload: unknown) => sha256(JSON.stringify([base, extra, payload]));
}

export function designWriteExpected(
  root: string,
  app: string,
  payload: unknown,
  files?: string[],
) {
  return captureDesignBase(root, app, files)(payload);
}

// Блокировка принадлежит одному приложению в одной рабочей копии.
// Пользователь смотрит diff без блокировки. Под ней остаётся синхронное применение.
export function withDesignWrite<T>(
  root: string,
  app: string,
  payload: unknown,
  expected: string,
  write: (staging: string) => T,
  files?: string[],
): T {
  if (app !== "components") {
    assertAppId(app);
  }
  root = realpathSync(root);
  const cache = join(root, ".cache", "opendesign");
  for (const dir of [join(root, ".cache"), cache]) {
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
    if (realpathSync(dir) !== dir) {
      throw new Error("Каталог блокировки ведёт через ссылку");
    }
  }
  const staging = mkdtempSync(join(cache, "prepare-"));
  try {
    const release = lockPublication(staging, join(cache, app + ".write"));
    try {
      if (expected !== designWriteExpected(root, app, payload, files)) {
        throw new DesignWriteConflict();
      }
      return write(staging);
    } finally {
      release();
    }
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

export function changesDiff(
  path: string,
  previous: string | undefined,
  incoming: string,
) {
  const lines = (content?: string) =>
    content?.replace(/\r?\n$/u, "").split(/\r?\n/u) ?? [];
  const before = lines(previous);
  const after = lines(incoming);
  let head = 0;
  let tail = 0;
  while (
    head < before.length &&
    head < after.length &&
    before[head] === after[head]
  ) {
    head++;
  }
  while (
    head + tail < before.length &&
    head + tail < after.length &&
    before[before.length - tail - 1] === after[after.length - tail - 1]
  ) {
    tail++;
  }
  const start = Math.max(0, head - 3);
  const end = Math.max(0, tail - 3);
  const beforeCount = before.length - start - end;
  const afterCount = after.length - start - end;
  return [
    "--- " + (previous === undefined ? "/dev/null" : "a/" + path),
    "+++ b/" + path,
    `@@ -${beforeCount ? start + 1 : start},${beforeCount} +${afterCount ? start + 1 : start},${afterCount} @@`,
    ...before.slice(start, head).map((line) => " " + line),
    ...before.slice(head, before.length - tail).map((line) => "-" + line),
    ...after.slice(head, after.length - tail).map((line) => "+" + line),
    ...before
      .slice(before.length - tail, before.length - end)
      .map((line) => " " + line),
  ].join("\n");
}
