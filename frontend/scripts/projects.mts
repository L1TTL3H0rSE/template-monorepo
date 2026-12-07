import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { assertFresh } from "./dist-fresh.mts";
import { dependencies, graph } from "./workspace-graph.mts";

export function pnpm(...args: string[]) {
  const cli = process.env.npm_execpath;
  if (!cli) {
    throw new Error("Запускайте команду через pnpm из frontend/");
  }
  execFileSync(process.execPath, [cli, ...args], { stdio: "inherit" });
}

export function buildDependencies(root: string, id: string) {
  const packages = graph(root);
  const needed = dependencies(packages, "applications/" + id);
  const done = new Set<string>();
  const rebuilt = new Set<string>();
  function build(name: string) {
    if (done.has(name)) {
      return;
    }
    done.add(name);
    const entry = packages.get(name)!;
    for (const dep of entry.dependencies) {
      build(dep);
    }
    if (!entry.scripts.build || !entry.path.startsWith("packages/")) {
      return;
    }
    const dir = join(root, entry.path);
    if (
      !entry.dependencies.some((dep) => rebuilt.has(dep)) &&
      existsSync(join(dir, "dist/.build-hash"))
    ) {
      try {
        assertFresh(dir);
        return;
      } catch (error) {
        console.log((error as Error).message);
      }
    }
    pnpm(
      "--filter",
      name,
      entry.scripts["build:local"] ? "build:local" : "build",
    );
    rebuilt.add(name);
  }
  for (const [name, entry] of packages) {
    if (needed.has(entry.path)) {
      build(name);
    }
  }
  return needed;
}

export function changedFiles(root: string, base?: string) {
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    })
      .split("\0")
      .filter(Boolean);
  try {
    const ref = base ? git("merge-base", "HEAD", base)[0]?.trim() : "HEAD";
    if (!ref) {
      return;
    }
    return [
      ...new Set([
        ...git(
          "diff",
          "--relative",
          "--name-only",
          "--no-renames",
          "-z",
          ref,
          "--",
          ".",
        ),
        ...git("ls-files", "--others", "--exclude-standard", "-z", "--", "."),
      ]),
    ];
  } catch {
    return;
  }
}

export function affected(root: string, ids: string[], files?: string[]) {
  const packages = graph(root);
  const result = new Map<string, Set<string>>();
  for (const id of ids) {
    const deps = dependencies(packages, "applications/" + id);
    const reasons = new Set<string>();
    for (const path of files ?? ["не удалось определить базу сравнения"]) {
      const owner = [...packages.values()].find((entry) =>
        path.startsWith(entry.path + "/"),
      );
      if (!owner || deps.has(owner.path)) {
        reasons.add(path);
      }
    }
    if (reasons.size) {
      result.set(id, reasons);
    }
  }
  return result;
}
