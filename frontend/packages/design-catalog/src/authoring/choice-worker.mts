import { parentPort, workerData } from "node:worker_threads";

import { z } from "zod";

import { publishDesign } from "../cli/publish.mts";

const { root, app, request } = workerData;
const { file, reason, title, expected } = z
  .object({
    kind: z.literal("choice"),
    file: z
      .string()
      .max(240)
      .regex(
        /^prototypes\/[a-z0-9-]+\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+(?:\.dc)?\.html$/u,
      ),
    reason: z.string().trim().min(1).max(1500),
    title: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[^\p{Cc}]+$/u),
    expected: z
      .string()
      .regex(/^[a-f0-9]{64}$/u)
      .optional(),
  })
  .strict()
  .parse(request);
const [, id, ...path] = file.split("/");
const result = publishDesign(
  root,
  [
    id!,
    path.join("/"),
    "--title=" + title,
    "--reason=" + reason,
    "--resources",
    expected ? "--expected=" + expected : "--dry-run",
  ],
  app,
);
parentPort!.postMessage(expected ? { file: result } : JSON.parse(result));
