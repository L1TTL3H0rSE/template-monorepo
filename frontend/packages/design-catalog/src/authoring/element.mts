import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";

import { z } from "zod";

import { htmlBinding, vueBinding } from "./element-bindings.mts";
import { anchor } from "./task-anchor.mts";
import { tokenConsumers } from "./token-consumers.mts";
import { catalogStates } from "../catalog/states.ts";
import { usageIndex } from "../cli/used-by.mts";
import {
  changesDiff,
  DesignWriteConflict,
  designWriteExpected,
  withDesignWrite,
} from "../designWrite.mts";
import { safeMarker, spacingNames } from "../liveProtocol.ts";
import { artifactPreviewHref, frameId } from "../model.ts";
import { loadCatalog, projectView } from "../project-catalog.mts";
import { sourceFile } from "../resources.mts";
import { sha256, workspaceProvenance } from "../snapshot.mts";
import { tokenValues } from "../token-values.mts";
import { isArtifactHtmlPath } from "../urls.ts";
import { componentsPath } from "../workspace-config.mts";

const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const identifier = z
  .string()
  .refine((value) => !!safeMarker(value))
  .optional();
const target = z.strictObject({
  kind: z.literal("element"),
  frame: z.string().min(1).max(512),
  variant: z.string().min(1).max(128).optional(),
  fixture: z.string().min(1).max(512).optional(),
  marker: identifier,
  id: identifier,
  entry: identifier,
});
const change = target.extend({
  scope: z.enum(["state", "instance"]),
  source: hash,
  token: z.string().regex(/^spacing-[a-z0-9-]{1,60}$/u),
  property: z.enum(spacingNames),
});
const request = z.discriminatedUnion("operation", [
  target.extend({ operation: z.literal("read") }),
  target.extend({
    operation: z.literal("impact"),
    token: z.string().regex(/^[a-z][a-z0-9-]{0,80}$/u),
  }),
  change.extend({ operation: z.literal("prepare") }),
  change.extend({ operation: z.literal("write"), expected: hash }),
]);

export type SourceTarget = z.infer<typeof target>;
export type ElementRequest = z.infer<typeof request>;
export type ElementSource = ReturnType<typeof locate>["info"];
export type ElementImpact = ReturnType<typeof tokenConsumers>;

function spacings(path: string) {
  const { base } = tokenValues({
    colors: {},
    spacing: {},
    ...JSON.parse(readFileSync(path, "utf8")),
  });
  return base
    .filter((token) => token.kind === "spacing")
    .map(({ name, value }) => ({ name, value }))
    .sort((a, b) => a.name.localeCompare(b.name, "en"));
}

function locate(root: string, app: string, input: SourceTarget) {
  const files: Record<string, string> = {};
  const base = workspaceProvenance(root, app, files);
  const project = loadCatalog(root, app);
  const states = catalogStates(projectView(project).sections);
  const state = states.find((s) => (frameId(s.file) ?? s.file) === input.frame);
  if (!state) {
    throw new Error("Состояние не зарегистрировано.");
  }
  const { paths, html } = anchor(project, state, input, files);
  const read = (file: string) => {
    const code = readFileSync(sourceFile(root, file), "utf8");
    if (files[file] !== sha256(code)) {
      throw new DesignWriteConflict();
    }
    return code;
  };
  const code = paths.html ? read(paths.html) : undefined;
  const binding = code && paths.html ? htmlBinding(code, input) : undefined;
  const vue = paths.implementation
    ? vueBinding(read(paths.implementation), input)
    : undefined;
  const primitive =
    vue && states.find((s) => s.item.primitive === vue.tag)?.item;
  const owners = !html
    ? []
    : states.filter((s) => {
        const targets = s.item.artifactTargets?.[s.values.join("/")];
        return (
          s.file === html ||
          s.artifact === html ||
          targets?.some((t) => t.entry === html)
        );
      });
  const key = state.values.join("/");
  const href = artifactPreviewHref(
    state.item,
    key,
    input.fixture,
    input.variant,
  );
  const entry =
    href && new URL(href, "https://catalog.invalid/").searchParams.get("state");
  const editable = !!(
    binding?.editable &&
    paths.html &&
    html?.startsWith("prototypes/") &&
    isArtifactHtmlPath(html) &&
    app !== "components" &&
    !html.endsWith(".dc.html")
  );
  const stateEntry =
    editable &&
    binding?.stateful &&
    input.entry &&
    input.entry === entry &&
    owners.every(
      (other) =>
        other === state ||
        other.item.scenarioIds?.[other.values.join("/")] !== entry,
    )
      ? entry
      : undefined;
  const styles =
    paths.html && binding
      ? binding.styles
          .map((href) => posix.join(posix.dirname(paths.html!), href))
          .filter((file) => !!files[file])
      : [];
  const tokenPath = posix.join(componentsPath(root), "src/design-tokens.json");
  const info = {
    source: sha256(
      JSON.stringify([
        base,
        input.frame,
        input.variant,
        input.fixture,
        input.marker,
        input.id,
        input.entry,
        paths,
      ]),
    ),
    paths,
    html: binding && { fragment: binding.fragment, line: binding.line },
    vue,
    component: primitive && {
      name: primitive.primitive,
      usages: usageIndex(root, primitive, states).imports.map(
        (entry) => entry.file + ":" + entry.line,
      ),
    },
    styles,
    tokenPath,
    tokens: spacings(sourceFile(root, tokenPath)),
    states: owners.map((s) => frameId(s.file) ?? s.file),
    stateEntry,
    editable,
  };
  return { info, binding, code };
}

export function elementSource(root: string, app: string, raw: unknown) {
  const input = request.parse(raw);
  const { info, binding, code } = locate(root, app, input);
  if (input.operation === "read") {
    return info;
  }
  if (input.operation === "impact") {
    return tokenConsumers(root, app, input.token);
  }
  if (input.source !== info.source) {
    throw new DesignWriteConflict();
  }
  const path = info.paths.html;
  if (
    !info.editable ||
    !path ||
    !code ||
    !binding ||
    (input.scope === "state" && !info.stateEntry) ||
    !info.tokens.some((token) => token.name === input.token)
  ) {
    throw new Error("Нет подтверждённой области для изменения отступа.");
  }
  const content = binding.change(
    input.property,
    input.token,
    input.scope === "state" ? info.stateEntry : undefined,
  );
  const payload = {
    source: input.source,
    path,
    from: sha256(code),
    to: sha256(content),
  };
  if (input.operation === "prepare") {
    return {
      expected: designWriteExpected(root, app, payload, [path]),
      diff: changesDiff(path, code, content),
    };
  }
  withDesignWrite(
    root,
    app,
    payload,
    input.expected,
    (staging) => {
      const file = sourceFile(root, path);
      if (readFileSync(file, "utf8") !== code) {
        throw new DesignWriteConflict();
      }
      const temp = join(staging, "element.html");
      writeFileSync(temp, content, { flag: "wx" });
      renameSync(temp, file);
    },
    [path],
  );
  return { path };
}
