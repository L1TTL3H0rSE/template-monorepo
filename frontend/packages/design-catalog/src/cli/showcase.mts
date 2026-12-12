import { readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import { publishedUrl } from "./mcp-publication.mts";
import { isLocalShowcase } from "../accessibility-dev.mts";
import { worktreeId } from "../snapshot.mts";

const marker = z.object({
  id: z.string(),
  development: z.boolean().optional(),
  worktree: z.string().optional(),
  a11yErrors: z.array(z.string()).optional(),
});

export async function resolveShowcase(
  root: string,
  app: string,
  signal: AbortSignal,
  explicit?: string,
): Promise<
  { base: string; revision?: string; a11yErrors?: string[] } | undefined
> {
  let base = explicit;
  if (!base) {
    try {
      const file = join(root, ".cache/opendesign", app + ".json");
      const active: { pid: number; url: string } = JSON.parse(
        readFileSync(file, "utf8"),
      );
      if (Number.isSafeInteger(active.pid) && active.pid > 0) {
        process.kill(active.pid, 0);
        base = active.url;
      }
    } catch (error) {
      if (
        !["ENOENT", "ESRCH"].includes(
          (error as NodeJS.ErrnoException).code ?? "",
        )
      ) {
        throw error;
      }
    }
  }
  if (!base) {
    return;
  }
  const url = new URL(base);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    (!explicit && !isLocalShowcase(url))
  ) {
    throw new Error("Для витрины нужен HTTP(S)-адрес без логина и пароля.");
  }
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(8000)]);
  let project;
  try {
    const response = await fetch(new URL("__design_project.json", url), {
      redirect: "error",
      signal: timeout,
    });
    if (response.ok) {
      project = marker.parse(await response.json());
    }
  } catch {
    signal.throwIfAborted();
    // После перезапуска тот же порт может принадлежать другой SPA.
    return;
  }
  if (!project || project.id !== app) {
    return;
  }
  if (project.development) {
    if (!isLocalShowcase(url) || project.worktree !== worktreeId(root, app)) {
      throw new Error("Dev-витрина не принадлежит этой рабочей копии проекта.");
    }
    return { base: url.href, a11yErrors: project.a11yErrors };
  }
  return publishedUrl(url, timeout);
}
