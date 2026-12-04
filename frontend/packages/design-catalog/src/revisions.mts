import { createHash } from "node:crypto";
import {
  existsSync,
  globSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

function redirect(url: string) {
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><title>Витрина интерфейсов</title>
<script>location.replace(${JSON.stringify(url)} + location.search + location.hash)</script>
<a href="${url}">Открыть витрину</a></html>\n`;
}

export function publishRevision(
  staging: string,
  bundle: string,
  output: string,
) {
  const files = globSync("**/*", { cwd: bundle })
    .filter((file) => statSync(join(bundle, file)).isFile())
    .map((file) => file.replaceAll("\\", "/"))
    .sort();
  const hash = createHash("sha256");
  for (const path of files) {
    hash.update(
      JSON.stringify([
        path,
        createHash("sha256")
          .update(readFileSync(join(bundle, path)))
          .digest("hex"),
      ]) + "\n",
    );
  }
  const revision = hash.digest("hex");
  const initial = !existsSync(join(output, "rev"));
  const root = initial ? join(staging, "site") : output;
  const archive = join(root, "rev");
  mkdirSync(archive, { recursive: true });
  if (!existsSync(join(archive, revision))) {
    renameSync(bundle, join(archive, revision));
  }
  mkdirSync(join(root, "latest"), { recursive: true });
  const revisions = readdirSync(archive, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^[a-f0-9]{64}$/.test(d.name))
    .map((d) => d.name)
    .sort();
  for (const [file, content] of [
    [
      "revisions.json",
      JSON.stringify({ latest: revision, revisions }, null, 2) + "\n",
    ],
    ["latest/index.html", redirect("../rev/" + revision + "/index.html")],
    ["index.html", redirect("./latest/index.html")],
  ] as const) {
    const temporary = join(staging, "pointer");
    writeFileSync(temporary, content);
    renameSync(temporary, join(root, file));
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
