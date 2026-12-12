import { parentPort, workerData } from "node:worker_threads";

import { elementSource } from "./element.mts";
import { DesignWriteConflict } from "../designWrite.mts";

const { root, app, request } = workerData;
try {
  parentPort!.postMessage(elementSource(root, app, request));
} catch (error) {
  if (!(error instanceof DesignWriteConflict)) {
    throw error;
  }
  parentPort!.postMessage({ conflict: true });
}
