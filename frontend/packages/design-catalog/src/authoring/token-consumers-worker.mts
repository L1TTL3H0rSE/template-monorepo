import { parentPort, workerData } from "node:worker_threads";

import { tokenConsumers } from "./token-consumers.mts";

parentPort!.postMessage(
  tokenConsumers(workerData.root, workerData.app, workerData.names),
);
