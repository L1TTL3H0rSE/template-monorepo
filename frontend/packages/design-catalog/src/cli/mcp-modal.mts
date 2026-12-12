import { readFileSync, realpathSync } from "node:fs";

import ts from "typescript";

import { htmlPreview } from "./mcp-privacy.mts";
import { sourceFile } from "../resources.mts";
import { workspace } from "./workspace.mts";

export const modalStateId = "components/modal/default";
export const modalResourceUri = "ui://opendesign/modal.html";
export const appMimeType = "text/html;profile=mcp-app";
export const appMeta = { ui: { csp: {} } };

export function modalResource(root: string) {
  const project = realpathSync(workspace(root, "components").project);
  const read = (file: string) =>
    readFileSync(sourceFile(project, `design-system/${file}`), "utf8");
  const css = read("tokens.css").replace(/<\/style/giu, "<\\/style");
  const script = read("samples.js").replace(/<\/script/giu, "<\\/script");
  const bridge = readFileSync(
    new URL("./mcp-modal-bridge.ts", import.meta.url),
    "utf8",
  );
  const bridgeScript = ts.transpileModule(bridge, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
    },
  }).outputText;
  // shortcut: подставляем две известные зависимости фрейма; при втором макете нужен общий сборщик.
  const frame = read("frames/modal.html");
  const sample = htmlPreview(frame);
  if (sample.unavailable) {
    throw new Error(sample.unavailable);
  }
  const stylesheet = '<link rel="stylesheet" href="../tokens.css">';
  const scriptTag = '<script src="../samples.js"></script>';
  if (!frame.includes(stylesheet) || !frame.includes(scriptTag)) {
    throw new Error("Ссылки на стили или скрипт HTML-фрейма Modal изменились.");
  }
  const text = frame
    .replace(
      stylesheet,
      () =>
        `<style>${css}\n.sample[data-frame] { box-sizing: border-box; min-height: 22rem; }</style>`,
    )
    .replace(
      scriptTag,
      () => `<script>${script}</script><script>${bridgeScript}</script>`,
    );
  return {
    contents: [
      { uri: modalResourceUri, mimeType: appMimeType, text, _meta: appMeta },
    ],
  };
}
