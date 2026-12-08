import {
  existsSync,
  globSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

import ts from "typescript";

const storyFile = /(?:\.stories\.[cm]?[jt]sx?|\.mdx)$/iu;
const extensions = "{js,mjs,cjs,ts,mts,cts}";

export function inside(root: string, path: string) {
  const to = relative(root, path);
  return to !== ".." && !to.startsWith(".." + sep) && !isAbsolute(to);
}

export function safeFile(root: string, path: string) {
  return (
    inside(root, path) &&
    existsSync(path) &&
    realpathSync(path) === path &&
    statSync(path).isFile()
  );
}

function slash(path: string) {
  return path.replaceAll("\\", "/");
}

function parse(file: string, text = readFileSync(file, "utf8")) {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
}

type Value =
  null | boolean | number | string | Value[] | { [key: string]: Value };

function object(value: Value | undefined): Record<string, Value> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value
    : undefined;
}

function literalName(node: ts.PropertyName | undefined) {
  return node &&
    (ts.isIdentifier(node) ||
      ts.isStringLiteral(node) ||
      ts.isNumericLiteral(node))
    ? node.text
    : undefined;
}

function sourceReader(source: ts.SourceFile) {
  const bindings = new Map<string, ts.Expression>();
  const imports = new Map<string, { file: string; member?: string }>();
  for (const statement of source.statements) {
    if (
      ts.isVariableStatement(statement) &&
      statement.declarationList.flags & ts.NodeFlags.Const
    ) {
      for (const item of statement.declarationList.declarations) {
        if (ts.isIdentifier(item.name) && item.initializer) {
          bindings.set(item.name.text, item.initializer);
        }
      }
    }
    if (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      const file = statement.moduleSpecifier.text;
      const clause = statement.importClause;
      if (clause?.name) {
        imports.set(clause.name.text, { file });
      }
      if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const item of clause.namedBindings.elements) {
          imports.set(item.name.text, {
            file,
            member: item.propertyName?.text ?? item.name.text,
          });
        }
      }
    }
  }
  function unwrap(
    node?: ts.Expression,
    seen = new Set<string>(),
  ): ts.Expression | undefined {
    if (!node) {
      return;
    }
    if (
      ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isParenthesizedExpression(node)
    ) {
      return unwrap(node.expression, seen);
    }
    if (ts.isIdentifier(node) && bindings.has(node.text)) {
      if (seen.has(node.text)) {
        return;
      }
      seen.add(node.text);
      return unwrap(bindings.get(node.text), seen);
    }
    return node;
  }
  function props(
    node?: ts.Expression,
    depth = 0,
  ): Map<string, ts.Expression | ts.MethodDeclaration> | undefined {
    const resolved = unwrap(node);
    if (!resolved || !ts.isObjectLiteralExpression(resolved) || depth > 30) {
      return;
    }
    const result = new Map<string, ts.Expression | ts.MethodDeclaration>();
    for (const prop of resolved.properties) {
      if (ts.isSpreadAssignment(prop)) {
        const inner = props(prop.expression, depth + 1);
        if (!inner) {
          return;
        }
        for (const [key, value] of inner) {
          result.set(key, value);
        }
        continue;
      }
      const key = literalName(prop.name);
      if (
        !key ||
        key === "__proto__" ||
        key === "constructor" ||
        key === "prototype"
      ) {
        return;
      }
      if (ts.isPropertyAssignment(prop)) {
        result.set(key, prop.initializer);
      } else if (
        ts.isShorthandPropertyAssignment(prop) ||
        ts.isMethodDeclaration(prop)
      ) {
        result.set(
          key,
          ts.isShorthandPropertyAssignment(prop) ? prop.name : prop,
        );
      } else {
        return;
      }
    }
    return result;
  }
  function value(node?: ts.Node, depth = 0): Value | undefined {
    if (!node || depth > 30 || ts.isMethodDeclaration(node)) {
      return;
    }
    const resolved = unwrap(node as ts.Expression);
    if (!resolved) {
      return;
    }
    if (ts.isStringLiteralLike(resolved)) {
      return resolved.text;
    }
    if (ts.isNumericLiteral(resolved)) {
      return Number(resolved.text);
    }
    if (
      ts.isPrefixUnaryExpression(resolved) &&
      resolved.operator === ts.SyntaxKind.MinusToken &&
      ts.isNumericLiteral(resolved.operand)
    ) {
      return -Number(resolved.operand.text);
    }
    if (
      resolved.kind === ts.SyntaxKind.TrueKeyword ||
      resolved.kind === ts.SyntaxKind.FalseKeyword
    ) {
      return resolved.kind === ts.SyntaxKind.TrueKeyword;
    }
    if (resolved.kind === ts.SyntaxKind.NullKeyword) {
      return null;
    }
    if (ts.isArrayLiteralExpression(resolved)) {
      const results: Value[] = [];
      for (const item of resolved.elements) {
        const entry = value(
          ts.isSpreadElement(item) ? item.expression : item,
          depth + 1,
        );
        if (
          entry === undefined ||
          (ts.isSpreadElement(item) && !Array.isArray(entry))
        ) {
          return;
        }
        if (ts.isSpreadElement(item) && Array.isArray(entry)) {
          results.push(...entry);
        } else {
          results.push(entry);
        }
      }
      return results;
    }
    const values = props(resolved);
    if (values) {
      const entries: [string, Value][] = [];
      for (const [key, child] of values) {
        const entry = value(child, depth + 1);
        if (entry === undefined) {
          return;
        }
        entries.push([key, entry]);
      }
      return Object.fromEntries(entries);
    }
  }
  const meta = source.statements.find(ts.isExportAssignment)?.expression;
  return { meta, props, value, unwrap, imports };
}

function dependencies(source: ts.SourceFile) {
  return [
    ...new Set(
      source.statements.flatMap((statement) =>
        ts.isImportDeclaration(statement) &&
        !statement.importClause?.isTypeOnly &&
        ts.isStringLiteral(statement.moduleSpecifier)
          ? [statement.moduleSpecifier.text]
          : [],
      ),
    ),
  ];
}

function configPaths(root: string) {
  return globSync("**/.storybook/main." + extensions, {
    cwd: root,
    exclude: (path) =>
      /(?:^|[\\/])(?:node_modules|\.git|dist|storybook-static|\.nuxt|\.output)(?:[\\/]|$)/u.test(
        path,
      ),
  })
    .filter((file) => safeFile(root, resolve(root, file)))
    .sort();
}

export function storySources(root: string, explicit: string[]) {
  const omitted: string[] = [];
  const environments: {
    path: string;
    dependencies: string[];
    configuration: string[];
  }[] = [];
  const matches = new Set<string>();
  const configs = configPaths(root);
  for (const config of configs) {
    const dir = dirname(resolve(root, config));
    for (const preview of globSync("preview." + extensions, { cwd: dir })) {
      const path = resolve(dir, preview);
      if (safeFile(root, path)) {
        const contents = parse(path);
        const reader = sourceReader(contents);
        environments.push({
          path: slash(relative(root, path)),
          dependencies: dependencies(contents),
          configuration: [
            ...[...(reader.props(reader.meta) ?? [])].map(
              ([key, node]) => key + ": " + node.getText(),
            ),
            ...contents.statements
              .filter(ts.isExpressionStatement)
              .map((node) => node.getText()),
          ],
        });
      }
    }
    if (explicit.length) {
      continue;
    }
    const reader = sourceReader(parse(resolve(root, config)));
    const stories = reader.props(reader.meta)?.get("stories");
    const paths = reader.value(stories);
    if (!Array.isArray(paths)) {
      omitted.push(
        config +
          ": пути вычисляются динамически. Передайте --file для каждого файла или шаблона.",
      );
      continue;
    }
    for (const item of paths) {
      const entry = object(item);
      const path =
        typeof item === "string"
          ? item
          : typeof entry?.directory === "string" &&
              (entry.files === undefined || typeof entry.files === "string")
            ? entry.directory +
              "/" +
              (entry.files ?? "**/*.stories.@(js|jsx|mjs|ts|tsx)")
            : undefined;
      if (!path) {
        omitted.push(
          config + ": неизвестная запись stories. Передайте --file.",
        );
        continue;
      }
      add(dir, path);
    }
  }
  for (const pattern of explicit) {
    add(root, pattern);
  }
  if (!configs.length && !explicit.length) {
    omitted.push("Не найдена .storybook/main. Укажите файлы через --file.");
  }
  function add(dir: string, pattern: string) {
    const absolute = resolve(dir, pattern);
    if (!inside(root, absolute)) {
      omitted.push(pattern + ": шаблон выходит за корень источника");
      return;
    }
    let found = false;
    for (const file of globSync(slash(relative(root, absolute)), {
      cwd: root,
    })) {
      const path = resolve(root, file);
      if (safeFile(root, path) && storyFile.test(file)) {
        matches.add(slash(file));
        found = true;
      }
    }
    if (!found) {
      omitted.push(pattern + ": не найдено допустимых CSF/MDX-файлов");
    }
  }
  return { paths: [...matches].sort(), omitted, environments };
}

export function slug(value: string) {
  return value
    .replace(/([a-z0-9])([A-Z])/gu, "$1-$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-|-$/gu, "");
}

function resolveVue(
  root: string,
  story: string,
  src: { file: string; member?: string } | undefined,
) {
  if (!src) {
    return;
  }
  const dir = dirname(story);
  const bases = src.file.startsWith(".")
    ? [resolve(dir, src.file)]
    : src.file.startsWith("@/")
      ? [
          ...slashedAncestors(root, dir).map((path) =>
            resolve(path, "src", src.file.slice(2)),
          ),
          ...slashedAncestors(root, dir).map((path) =>
            resolve(path, "app", src.file.slice(2)),
          ),
        ]
      : [];
  for (const base of bases) {
    if (base.endsWith(".vue") && safeFile(root, base)) {
      return slash(relative(root, base));
    }
    if (!src.member) {
      continue;
    }
    for (const entry of [base + ".ts", resolve(base, "index.ts")]) {
      if (!safeFile(root, entry)) {
        continue;
      }
      for (const statement of parse(entry).statements) {
        if (
          ts.isExportDeclaration(statement) &&
          statement.moduleSpecifier &&
          ts.isStringLiteral(statement.moduleSpecifier) &&
          statement.exportClause &&
          ts.isNamedExports(statement.exportClause) &&
          statement.exportClause.elements.some(
            (item) => item.name.text === src.member,
          )
        ) {
          const path = resolve(dirname(entry), statement.moduleSpecifier.text);
          if (path.endsWith(".vue") && safeFile(root, path)) {
            return slash(relative(root, path));
          }
        }
      }
    }
  }
}

function slashedAncestors(root: string, dir: string) {
  const paths = [dir];
  while (dir !== root && inside(root, dir)) {
    dir = dirname(dir);
    paths.push(dir);
  }
  return paths;
}

export interface Story {
  storyId: string;
  path: string;
  exportName: string;
  group: string;
  title: string;
  label: string;
  frame: string;
  dependencies: string[];
  result: "static" | "vue-wrapper" | "manual";
  notes: string[];
  source?: string;
  args?: Record<string, Value>;
  props?: Record<string, Value>;
  argTypes?: Record<string, Value>;
  parameters?: Record<string, Value>;
}

export function analyzeStory(root: string, file: string): Story[] {
  const path = resolve(root, file);
  if (!safeFile(root, path)) {
    throw new Error("Недопустимый путь истории: " + file);
  }
  const source = parse(path);
  const reader = sourceReader(source);
  const meta = reader.props(reader.meta);
  const titleValue = reader.value(meta?.get("title"));
  const title =
    typeof titleValue === "string" ? titleValue : file.replace(storyFile, "");
  const id = reader.value(meta?.get("id"));
  const storyGroup = typeof id === "string" ? slug(id) : slug(title);
  const group = "components/storybook-" + storyGroup;
  const deps = dependencies(source);
  function entry(name: string, label: string): Story {
    const state = slug(name);
    return {
      storyId: storyGroup + "--" + state,
      path: file,
      exportName: name,
      group,
      title,
      label,
      frame: group + "/" + state,
      dependencies: deps,
      result: "manual",
      notes: [],
    };
  }
  if (file.endsWith(".mdx")) {
    const text = source.getFullText();
    const doc = entry("docs", title);
    doc.notes.push("MDX: перенесите текст и блоки документации вручную");
    doc.notes.push(
      ...[...text.matchAll(/\bof=\{([^}]+)\}/gu)].map(
        (match) => "Canvas/контракт: " + match[1],
      ),
    );
    doc.notes.push(
      ...[...text.matchAll(/\]\(([^)]+)\)/gu)].map(
        (match) => "Ссылка: " + match[1],
      ),
    );
    return [doc];
  }
  const stories: Story[] = [];
  const include = reader.value(meta?.get("includeStories"));
  const exclude = reader.value(meta?.get("excludeStories"));
  const dynamicFilter =
    (meta?.has("includeStories") && !Array.isArray(include)) ||
    (meta?.has("excludeStories") && !Array.isArray(exclude));
  const exports = source.statements.flatMap(
    (statement): [string, ts.Expression | undefined][] => {
      if (
        ts.isVariableStatement(statement) &&
        statement.modifiers?.some(
          (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
        )
      ) {
        return statement.declarationList.declarations.flatMap((item) =>
          ts.isIdentifier(item.name)
            ? [[item.name.text, item.initializer]]
            : [],
        );
      }
      if (
        ts.isExportDeclaration(statement) &&
        !statement.isTypeOnly &&
        statement.exportClause &&
        ts.isNamedExports(statement.exportClause)
      ) {
        return statement.exportClause.elements
          .filter((item) => !item.isTypeOnly && item.name.text !== "default")
          .map((item) => [
            item.name.text,
            statement.moduleSpecifier
              ? undefined
              : (item.propertyName ?? item.name),
          ]);
      }
      if (
        ts.isFunctionDeclaration(statement) &&
        statement.name &&
        statement.modifiers?.some(
          (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
        ) &&
        !statement.modifiers.some(
          (modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword,
        )
      ) {
        return [[statement.name.text, undefined]];
      }
      return [];
    },
  );
  for (const [name, node] of exports) {
    if (
      name === "__namedExportsOrder" ||
      (Array.isArray(include) && !include.includes(name)) ||
      (Array.isArray(exclude) && exclude.includes(name))
    ) {
      continue;
    }
    const story = reader.props(node);
    const label = reader.value(story?.get("name"));
    const item = entry(name, typeof label === "string" ? label : name);
    stories.push(item);
    if (!meta || !story || !storyGroup || dynamicFilter) {
      item.notes.push(
        "Динамический CSF, фильтр экспортов или неподдерживаемая форма истории",
      );
      continue;
    }
    for (const field of ["args", "argTypes", "parameters"] as const) {
      const common = object(reader.value(meta.get(field)));
      const own = object(reader.value(story.get(field)));
      if ((meta.has(field) && !common) || (story.has(field) && !own)) {
        item.notes.push("Динамические " + field + " требуют разбора");
      }
      item[field] = { ...common, ...own };
    }
    item.props = Object.fromEntries(
      Object.entries(item.args ?? {}).map(([key, value]) => {
        const type = object(item.argTypes?.[key]);
        const mapping = object(type?.mapping);
        return [
          key,
          typeof value === "string" && mapping && Object.hasOwn(mapping, value)
            ? mapping[value]!
            : value,
        ];
      }),
    );
    for (const field of [
      "decorators",
      "loaders",
      "globals",
      "beforeEach",
      "afterEach",
      "play",
    ] as const) {
      for (const object of [meta, story]) {
        const code = object.get(field);
        if (code) {
          item.notes.push(
            field +
              (field === "play"
                ? " — кандидат на шаги, проверьте ожидания: "
                : ": ") +
              code.getText(),
          );
        }
      }
    }
    const render = story.get("render") ?? meta.get("render");
    const component = story.get("component") ?? meta.get("component");
    const resolved =
      component && !ts.isMethodDeclaration(component)
        ? reader.unwrap(component)
        : undefined;
    if (resolved && ts.isIdentifier(resolved)) {
      item.source = resolveVue(root, path, reader.imports.get(resolved.text));
    }
    if (render) {
      const code = ts.isMethodDeclaration(render)
        ? render
        : (reader.unwrap(render) ?? render);
      const body = code.getText();
      const identifiers = new Set<string>();
      function collect(node: ts.Node) {
        if (ts.isIdentifier(node)) {
          identifiers.add(node.text);
        }
        node.forEachChild(collect);
      }
      collect(code);
      const vueImports = [...reader.imports]
        .filter(([binding]) => identifiers.has(binding))
        .flatMap(([, imported]) => resolveVue(root, path, imported) ?? []);
      item.notes.push("render: " + body);
      if (vueImports.length) {
        item.source = vueImports[0];
        item.notes.push("Vue-обвязка: " + vueImports.join(", "));
        item.result = "vue-wrapper";
      }
    } else if (!item.source) {
      item.notes.push("Исходный Vue-компонент не разрешён статически");
    } else if (!item.notes.length) {
      item.result = "static";
    }
  }
  if (!stories.length) {
    const item = entry("unresolved", title);
    item.notes.push("Не найдены поддерживаемые именованные экспорты");
    stories.push(item);
  }
  return stories;
}
