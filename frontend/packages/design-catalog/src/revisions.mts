import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { acceptedResource } from "./catalog/acceptedStates.ts";
import { fileHashes, revisionId } from "./snapshot.mts";

const home = `<!doctype html><html lang="ru"><meta charset="utf-8"><title>Витрина интерфейсов</title>
<script>location.replace("./latest/index.html" + location.search + location.hash)</script>
<a href="./latest/index.html">Открыть витрину</a></html>\n`;

const latest = `<!doctype html><html lang="ru"><meta charset="utf-8"><title>Витрина интерфейсов</title>
<p role="status">Открываем витрину…</p>
<script type="module">
try {
  const response = await fetch("../revisions.json", { cache: "no-store" });
  if (!response.ok) throw new Error();
  const { latest } = await response.json();
  if (typeof latest !== "string" || !/^[a-f0-9]{64}$/.test(latest)) throw new Error();
  location.replace("../rev/" + latest + "/index.html" + location.search + location.hash);
} catch {
  document.querySelector("p").textContent = "Не удалось загрузить список версий. Обновите страницу.";
}
</script></html>\n`;

// Непустую папку нельзя подменить вторым rename. При восстановлении
// удаляется только файл умершего владельца с его уникальным именем.
export function lockPublication(staging: string, lock: string) {
  const ready = join(staging, "owner");
  const owner = process.pid + "-" + randomUUID();
  mkdirSync(ready);
  writeFileSync(join(ready, owner), "");
  if (existsSync(lock)) {
    if (realpathSync(lock) !== lock) {
      throw new Error("Путь блокировки ведёт через ссылку");
    }
    const names = readdirSync(lock);
    if (names.length) {
      const name = names[0]!;
      const pid = /^([1-9]\d*)-[a-f0-9-]{36}$/u.exec(name)?.[1];
      if (!pid || names.length !== 1) {
        throw new Error("Не удалось определить владельца публикации: " + lock);
      }
      try {
        process.kill(Number(pid), 0);
        throw new Error("Уже выполняется публикация, процесс " + pid);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") {
          throw error;
        }
      }
      unlinkSync(join(lock, name));
    }
    rmdirSync(lock);
  }
  renameSync(ready, lock);
  return () => {
    unlinkSync(join(lock, owner));
    rmdirSync(lock);
  };
}

export function publishRevision(
  staging: string,
  bundle: string,
  output: string,
  // Принятые ревизии раскладываются до составления списка версий.
  accepted?: { index: string; restore: (archive: string) => void },
) {
  const revision = revisionId(fileHashes(bundle));
  const initial = !existsSync(join(output, "rev"));
  const root = initial ? join(staging, "site") : output;
  const archive = join(root, "rev");
  const dir = join(archive, revision);
  mkdirSync(archive, { recursive: true });
  if (!existsSync(dir)) {
    renameSync(bundle, dir);
  } else if (
    realpathSync(dir) !== dir ||
    revisionId(fileHashes(dir)) !== revision
  ) {
    throw new Error("Повреждён существующий архив " + revision);
  }
  accepted?.restore(archive);
  mkdirSync(join(root, "latest"), { recursive: true });
  const revisions = readdirSync(archive, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^[a-f0-9]{64}$/u.test(d.name))
    .map((d) => d.name)
    .sort();
  const identity = readFileSync(join(dir, "__design_project.json"), "utf8");
  // Все точки входа читают один указатель. Меняем его последним.
  for (const [file, content] of [
    ["index.html", home],
    ["latest/index.html", latest],
    ["__design_project.json", identity],
    ["latest/__design_project.json", identity],
    ...(accepted ? [[acceptedResource, accepted.index] as const] : []),
    [
      "revisions.json",
      JSON.stringify({ latest: revision, revisions }, null, 2) + "\n",
    ],
  ] as const) {
    const target = join(root, file);
    if (existsSync(target)) {
      if (realpathSync(target) !== target) {
        throw new Error("Путь публикации ведёт через ссылку: " + target);
      }
      if (readFileSync(target, "utf8") === content) {
        continue;
      }
    }
    const temporary = join(staging, "pointer");
    writeFileSync(temporary, content);
    renameSync(temporary, target);
  }
  if (initial) {
    const previous = join(staging, "previous-site");
    if (existsSync(output)) {
      renameSync(output, previous);
    }
    try {
      renameSync(root, output);
    } catch (error) {
      if (existsSync(previous)) {
        renameSync(previous, output);
      }
      throw error;
    }
  }
  return join(output, "rev", revision);
}
