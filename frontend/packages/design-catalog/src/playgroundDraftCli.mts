import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";

import { appContracts } from "./app-contracts.mts";
import { runPlaygroundDraft } from "./playgroundDraft.mts";
import { designProject } from "./project-catalog.mts";

try {
  const { values } = parseArgs({
    options: {
      app: { type: "string" },
      file: { type: "string" },
      write: { type: "boolean" },
    },
  });
  if (!values.file) {
    throw new Error("Укажите файл черновика через --file.");
  }
  const selected = designProject(process.cwd(), values.app);
  const raw = await readFile(values.file, "utf8");
  if (raw.length > 500_000) {
    throw new Error("Черновик слишком большой.");
  }
  const document: unknown = JSON.parse(raw);
  if (!document || typeof document !== "object" || Array.isArray(document)) {
    throw new Error("Файл черновика должен содержать объект JSON.");
  }
  const outcome = await runPlaygroundDraft(
    selected.root,
    selected.id,
    { ...document, operation: values.write ? "write" : "prepare" },
    selected.id === "components" ? undefined : appContracts(selected).read,
  );
  console.log(JSON.stringify(outcome.body, null, 2));
  if (outcome.status >= 400) {
    process.exitCode = 1;
  }
} catch (reason) {
  console.error(reason instanceof Error ? reason.message : String(reason));
  process.exitCode = 1;
}
