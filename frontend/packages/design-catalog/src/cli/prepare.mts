import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  statSync,
  globSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

import { workspace } from "./workspace.mts";

const execute = promisify(execFile);

const patterns = [
  "packages/components/{src,scripts,design}/**/*.*",
  "packages/components/package.json",
  "packages/components/tsconfig.json",
  "opendesign/design-system/frames/**/*.html",
  "opendesign/design-system/{DESIGN.md,links.html,manifest.json}",
  "opendesign/publish.json",
  "pnpm-lock.yaml",
];

export function prepareInputs(root: string) {
  return [
    "packages/components/src",
    "packages/components/scripts",
    "packages/components/design",
    "packages/components/package.json",
    "packages/components/tsconfig.json",
    "opendesign/design-system/frames",
    "opendesign/design-system/DESIGN.md",
    "opendesign/design-system/links.html",
    "opendesign/design-system/manifest.json",
    "opendesign/publish.json",
    "pnpm-lock.yaml",
  ].map((file) => join(root, file));
}

function inputs(root: string) {
  const hash = createHash("sha256");
  for (const file of globSync(patterns, { cwd: root }).sort()) {
    if (file.endsWith(".tmp") || !statSync(join(root, file)).isFile()) {
      continue;
    }
    const path = join(root, file);
    hash
      .update(relative(root, path).replaceAll("\\", "/"))
      .update(readFileSync(path));
  }
  return hash.digest("hex");
}

function write(path: string, data: Buffer) {
  if (existsSync(path) && readFileSync(path).equals(data)) {
    return;
  }
  mkdirSync(dirname(path), { recursive: true });
  const temporary = path + "." + process.pid + ".tmp";
  writeFileSync(temporary, data);
  renameSync(temporary, path);
}

// Один писатель для всех Vite-процессов. После аварии владельца освободить блокировку.
async function acquire(lock: string) {
  for (let attempt = 0; attempt < 1200; attempt++) {
    try {
      writeFileSync(lock, String(process.pid), { flag: "wx" });
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        throw error;
      }
    }
    try {
      const owner = readFileSync(lock, "utf8");
      if (owner) {
        process.kill(Number(owner), 0);
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ESRCH") {
        try {
          unlinkSync(lock);
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ENOENT") {
            throw e;
          }
        }
      } else if (code !== "ENOENT") {
        throw error;
      }
    }
    await sleep(100);
  }
  throw new Error("Истекло ожидание генерации дизайн-системы: " + lock);
}

export async function prepareDesign(
  root: string,
  id?: string,
  force = false,
  copyOnly = false,
) {
  const { project } = workspace(root, id);
  const dir = join(root, ".cache");
  mkdirSync(dir, { recursive: true });
  const lock = join(dir, "design-system.lock");
  const stamp = join(dir, "design-system.sha256");
  const source = join(root, "opendesign/design-system");
  await acquire(lock);
  try {
    const key = copyOnly ? "" : inputs(root);
    if (
      !copyOnly &&
      (force ||
        !existsSync(stamp) ||
        readFileSync(stamp, "utf8") !== key ||
        !existsSync(join(dir, "design-system.catalog.json")) ||
        ["catalog.json", "tokens.css", "samples.js", "components.html"].some(
          (file) => !existsSync(join(source, file)),
        ))
    ) {
      await execute(process.execPath, ["scripts/prepare-design-system.mts"], {
        cwd: join(root, "packages/components"),
      });
      write(stamp, Buffer.from(key));
    }
    if (project !== join(root, "opendesign")) {
      const dest = join(project, "design-system");
      for (const file of globSync("**/*.*", { cwd: source }).sort()) {
        if (file === "metadata.json" || file.endsWith(".tmp")) {
          continue;
        }
        const path = join(dest, file);
        mkdirSync(dirname(path), { recursive: true });
        if (
          realpathSync(dirname(path)) !== dirname(path) ||
          (existsSync(path) && realpathSync(path) !== path)
        ) {
          throw new Error("Недопустимый путь дизайн-системы: " + path);
        }
        write(path, readFileSync(join(source, file)));
      }
    }
  } finally {
    unlinkSync(lock);
  }
}
