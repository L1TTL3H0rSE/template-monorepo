import { existsSync, readFileSync, realpathSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

import { discoverFrameEntries } from "./discover.mts";
import type { ComponentContract } from "./playground.ts";
import type { designProject } from "./project-catalog.mts";

type Reader = {
  read(path: string): ComponentContract;
  update(path: string, text?: string): void;
};

function within(directory: string, file: string) {
  const path = relative(directory, file);
  return (
    !!path && path !== ".." && !path.startsWith(".." + sep) && !isAbsolute(path)
  );
}

export function appContracts(project: ReturnType<typeof designProject>) {
  const roots = project.sources
    .filter(({ primitive }) => !primitive)
    .map(({ directory }) => directory);
  const config = resolve(project.directory, "tsconfig.json");
  const inputs = [
    resolve(project.directory, "app"),
    resolve(project.directory, "screens"),
    config,
  ];
  const loader = resolve(
    project.components,
    "scripts/read-component-contracts.mts",
  );
  let reader: Promise<Reader> | undefined;

  async function read(file: string | undefined) {
    if (
      !file ||
      !roots.some((root) => within(root, file)) ||
      !existsSync(file) ||
      !existsSync(loader) ||
      !existsSync(config)
    ) {
      return;
    }
    if (resolve(file) !== realpathSync(file) || !file.endsWith(".vue")) {
      return;
    }
    reader ??= import(pathToFileURL(loader).href).then(
      ({ appComponentContractReader }) =>
        appComponentContractReader(config) as Reader,
    );
    const active = await reader;
    active.update(file, readFileSync(file, "utf8"));
    return active.read(file);
  }

  return {
    read,
    inputs,
    async update(file: string, event: string) {
      if (resolve(file) === config) {
        reader = undefined;
        return;
      }
      if (
        reader &&
        inputs.some((path) => within(path, file)) &&
        /\.(?:vue|[cm]?tsx?)$/u.test(file)
      ) {
        const active = await reader;
        const source =
          event !== "unlink" && existsSync(file)
            ? readFileSync(file, "utf8")
            : undefined;
        active.update(file, source);
      }
    },
    async handle(req: IncomingMessage, res: ServerResponse) {
      const frame = new URL(
        req.url ?? "/",
        "http://localhost",
      ).searchParams.get("frame");
      if (
        req.method !== "GET" ||
        !frame ||
        !/^[a-z0-9-]+(?:\/[a-z0-9-]+){2,}$/u.test(frame)
      ) {
        res.writeHead(400).end();
        return;
      }
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      try {
        const entry = discoverFrameEntries(
          project.roots,
          project.sources,
          false,
        ).find(({ descriptor }) =>
          Object.keys(descriptor.states).some(
            (state) => descriptor.group + "/" + state === frame,
          ),
        );
        const contract = await read(entry?.implementation);
        if (!contract) {
          res.writeHead(404).end();
        } else {
          res.end(JSON.stringify(contract));
        }
      } catch {
        res.writeHead(422).end();
      }
    },
  };
}
