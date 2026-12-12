import { parentPort, workerData } from "node:worker_threads";

import { designTask, taskRevisions } from "./task.mts";

const { root, app, request, base } = workerData;
parentPort!.postMessage(
  request?.operation === "revisions"
    ? taskRevisions(root, app)
    : await designTask(root, app, request, AbortSignal.timeout(140_000), base),
);
