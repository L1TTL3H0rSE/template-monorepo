import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import type { tokenConsumers } from "./token-consumers.mts";
import { changeToken } from "./token-source.mts";
import { readInWorker } from "../cli/mcp-worker.mts";
import { workspace } from "../cli/workspace.mts";
import {
  captureDesignBase,
  changesDiff,
  DesignWriteConflict,
  withDesignWrite,
} from "../designWrite.mts";
import { sourceFile } from "../resources.mts";
import { sha256 } from "../snapshot.mts";
import { tokenValues } from "../token-values.mts";
import { componentsPath } from "../workspace-config.mts";

const edit = z
  .object({
    name: z.string().regex(/^[a-z][a-z0-9-]{0,100}$/u),
    value: z.string().trim().min(1).max(128),
    variant: z
      .object({
        axis: z.enum(["theme", "density"]),
        id: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/u),
      })
      .strict()
      .optional(),
  })
  .strict();
const request = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("list") }).strict(),
  edit.extend({ operation: z.literal("prepare") }),
  edit.extend({
    operation: z.literal("write"),
    shared: z.literal(true),
    expected: z.string().regex(/^[a-f0-9]{64}$/u),
  }),
]);
export type TokenRequest = z.infer<typeof request>;

export async function tokenOperation(
  root: string,
  app: string,
  input: unknown,
  signal = AbortSignal.timeout(45_000),
) {
  const action = request.parse(input);
  const selected = workspace(root, app);
  const path = componentsPath(selected.root) + "/src/design-tokens.json";
  const file = sourceFile(selected.root, path);
  const source = readFileSync(file, "utf8");
  if (action.operation === "list") {
    return {
      operation: action.operation,
      path,
      values: tokenValues(JSON.parse(source)),
    };
  }
  const change = edit.strip().parse(action);
  const { edited, affected, previous, updated } = changeToken(source, change);
  if (edited === source) {
    throw new Error("Значение токена не изменилось.");
  }
  const impact = (await readInWorker(
    new URL("./token-consumers-worker.mts", import.meta.url),
    {
      root: selected.root,
      app,
      names: affected,
    },
    signal,
  )) as ReturnType<typeof tokenConsumers>;
  const payload = {
    kind: "token",
    app,
    path,
    change,
    source: sha256(source),
    next: sha256(edited),
    impact,
  };
  const expected = captureDesignBase(
    selected.root,
    "components",
    impact.direct,
  )(payload);
  if (readFileSync(file, "utf8") !== source) {
    throw new DesignWriteConflict();
  }
  signal.throwIfAborted();
  if (action.operation === "prepare") {
    return {
      operation: action.operation,
      path,
      change,
      previous,
      updated,
      impact,
      expected,
      diff: changesDiff(path, source, edited),
    };
  }
  if (expected !== action.expected) {
    throw new DesignWriteConflict();
  }
  // У всех приложений одна библиотека. Блокировка должна быть общей и при
  // одновременных запросах из разных запущенных витрин.
  withDesignWrite(
    selected.root,
    "components",
    payload,
    expected,
    (staging) => {
      const tmp = join(staging, "design-tokens.json");
      writeFileSync(tmp, edited, { flag: "wx" });
      renameSync(tmp, file);
    },
    impact.direct,
  );
  return { operation: action.operation, path, change, updated, impact };
}
export type TokenResult = Awaited<ReturnType<typeof tokenOperation>>;
