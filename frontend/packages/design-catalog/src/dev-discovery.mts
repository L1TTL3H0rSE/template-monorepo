import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import { dirname, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import type { Workspace } from "./cli/workspace.mts";

export function devDiscovery(project: Workspace) {
  const file = resolve(project.root, ".cache/opendesign", project.id + ".json");
  const instance = randomUUID();
  let record: string | undefined;
  let writing: Promise<void> | undefined;
  return {
    listen(server: Pick<Server, "address">, base: string, https: boolean) {
      const address = server.address();
      if (!address || typeof address === "string") {
        return;
      }
      let host = address.address;
      if (host === "0.0.0.0") {
        host = "127.0.0.1";
      } else if (host.includes(":")) {
        host = `[${host === "::" ? "::1" : host}]`;
      }
      const url = `${https ? "https" : "http"}://${host}:${address.port}${base}`;
      console.log(`OpenDesign (${project.id}): ${url}`);
      const data = JSON.stringify({
        url,
        id: project.id,
        pid: process.pid,
        instance,
      });
      writing = (async () => {
        const temp = `${file}.${instance}.tmp`;
        await mkdir(dirname(file), { recursive: true });
        try {
          await writeFile(temp, data);
          for (let attempt = 0; ; attempt++) {
            try {
              await rename(temp, file);
              record = data;
              return;
            } catch (error) {
              const { code } = error as NodeJS.ErrnoException;
              if (attempt === 7 || (code !== "EPERM" && code !== "EBUSY")) {
                throw error;
              }
              await delay(25 * (attempt + 1));
            }
          }
        } finally {
          if (!record) {
            await rm(temp, { force: true });
          }
        }
      })();
      return writing;
    },
    async close() {
      await writing;
      if (!record) {
        return;
      }
      const current = await readFile(file, "utf8").catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") {
            throw error;
          }
        },
      );
      if (current === record) {
        await rm(file, { force: true });
      }
    },
  };
}
