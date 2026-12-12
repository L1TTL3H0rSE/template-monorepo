import { existsSync, globSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, resolve } from "node:path";

import ts from "typescript";
import { parse } from "vue/compiler-sfc";
import { createChecker } from "vue-component-meta";

import type { Property } from "./playground.ts";
import type { PlaygroundBindings } from "./playgroundMappings.ts";

const require = createRequire(import.meta.url);

type ControlValue = string | number | boolean;

export interface ComponentContract {
  example?: {
    props?: Record<string, ControlValue>;
    slots?: Record<string, string>;
  };
  matrix?: {
    mode?: "shared" | "isolated";
    axes?: string[];
    excluded?: { match: Record<string, ControlValue>; reason: string }[];
  };
  modifiers?: Record<string, ControlValue[]>;
  editors?: Record<string, NonNullable<Property["editor"]>>;
  bindings?: PlaygroundBindings;
  slots?: Record<string, string>;
  tokens?: string[];
  behavior?: string;
}

export function appComponentContractReader(tsconfig: string) {
  const checker = createChecker(tsconfig);
  const updated = new Map<string, string>();
  return {
    read(file: string) {
      const { name, props, slots, events, models } = readComponentContract(
        file,
        checker,
        false,
      );
      return { id: name, name, props, slots, events, models };
    },
    update(file: string, text?: string) {
      file = file.replaceAll("\\", "/");
      if (text === undefined) {
        updated.delete(file);
        checker.deleteFile(file);
      } else if (updated.get(file) !== text) {
        updated.set(file, text);
        if (file.endsWith(".vue")) {
          // vue-component-meta дописывает код к setup. У однострочного SFC
          // без завершающего перевода строки defineProps может исчезнуть.
          const setup = parse(text, { filename: file }).descriptor.scriptSetup;
          if (setup && !setup.content.endsWith("\n")) {
            const end = setup.loc.end.offset;
            text = text.slice(0, end) + "\n" + text.slice(end);
          }
        }
        checker.updateFile(file, text);
      }
    },
  };
}

export function componentContracts(directory: string, config: string) {
  const files = globSync("[A-Z]*.vue", { cwd: directory }).sort();
  for (const file of globSync("[A-Z]*.contract.ts", { cwd: directory })) {
    const source = file.replace(/\.contract\.ts$/u, ".vue");
    if (!files.includes(source)) {
      console.warn(
        `У контракта ${resolve(directory, file)} нет исходника ${resolve(directory, source)}`,
      );
    }
  }
  const checker = createChecker(config);
  return files.map((file) =>
    readComponentContract(resolve(directory, file), checker),
  );
}

function literal(source: string): string | number | boolean | undefined {
  const file = ts.createSourceFile(
    "default.ts",
    `(${source})`,
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.TS,
  );
  const statement = file.statements.length === 1 && file.statements[0];
  if (
    !statement ||
    !ts.isExpressionStatement(statement) ||
    !ts.isParenthesizedExpression(statement.expression)
  ) {
    return;
  }
  const value = statement.expression.expression;
  if (ts.isStringLiteralLike(value)) {
    return value.text;
  }
  if (ts.isNumericLiteral(value)) {
    return Number(value.text);
  }
  if (
    ts.isPrefixUnaryExpression(value) &&
    value.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(value.operand)
  ) {
    return -Number(value.operand.text);
  }
  if (
    value.kind === ts.SyntaxKind.TrueKeyword ||
    value.kind === ts.SyntaxKind.FalseKeyword
  ) {
    return value.kind === ts.SyntaxKind.TrueKeyword;
  }
}

function propDocumentation(file: string) {
  const { descriptor } = parse(readFileSync(file, "utf8"), { filename: file });
  const script = descriptor.scriptSetup;
  const documentation = new Map<string, string>();
  if (!script) {
    return documentation;
  }
  const source = ts.createSourceFile(
    file + ".ts",
    script.content,
    ts.ScriptTarget.Latest,
    true,
  );
  const types = new Map(
    source.statements.flatMap((statement) =>
      ts.isInterfaceDeclaration(statement)
        ? [[statement.name.text, statement.members] as const]
        : ts.isTypeAliasDeclaration(statement) &&
            ts.isTypeLiteralNode(statement.type)
          ? [[statement.name.text, statement.type.members] as const]
          : [],
    ),
  );
  function visit(node: ts.Node) {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "defineProps"
    ) {
      const type = node.typeArguments?.[0];
      const fields =
        type &&
        (ts.isTypeLiteralNode(type)
          ? type.members
          : ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName)
            ? types.get(type.typeName.text)
            : undefined);
      for (const field of fields ?? []) {
        if (
          ts.isPropertySignature(field) &&
          (ts.isIdentifier(field.name) || ts.isStringLiteral(field.name))
        ) {
          const description = ts
            .getJSDocCommentsAndTags(field)
            .filter(ts.isJSDoc)
            .map((comment) => ts.getTextOfJSDocComment(comment.comment))
            .filter(Boolean)
            .join("\n");
          if (description) {
            documentation.set(field.name.text, description);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return documentation;
}

function readComponentContract(
  file: string,
  checker: ReturnType<typeof createChecker>,
  includeAdditions = true,
) {
  const name = basename(file, ".vue");
  const metadata = file.replace(/\.vue$/u, ".contract.ts");
  delete require.cache[metadata];
  const contract: ComponentContract | undefined =
    includeAdditions && existsSync(metadata)
      ? require(metadata).default
      : undefined;
  const meta = checker.getComponentMeta(file);
  const documentation = propDocumentation(file);
  const props = meta.props
    .filter((property) => !property.global)
    .map((property) => {
      const {
        name,
        type,
        required,
        description,
        default: defaultValue,
      } = property;
      const typeObject = property.getTypeObject();
      const members = (
        typeObject.isUnion() ? typeObject.types : [typeObject]
      ).filter(
        (member) =>
          !(member.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)),
      );
      const options = members.every(
        (member) => member.isStringLiteral() || member.isNumberLiteral(),
      )
        ? members.map((member) => member.value)
        : [];
      let kind: "enum" | "boolean" | "string" | "number" | undefined;
      if (options.length) {
        kind = "enum";
      } else if (
        members.length &&
        members.every((member) => member.flags & ts.TypeFlags.BooleanLike)
      ) {
        kind = "boolean";
      } else if (
        members.length === 1 &&
        members[0]!.flags & ts.TypeFlags.String
      ) {
        kind = "string";
      } else if (
        members.length === 1 &&
        members[0]!.flags & ts.TypeFlags.Number
      ) {
        kind = "number";
      }
      let initial = contract?.example?.props?.[name];
      if (initial === undefined && defaultValue !== undefined) {
        const value = literal(defaultValue);
        if (
          kind === typeof value ||
          (kind === "enum" && options.some((option) => option === value))
        ) {
          initial = value;
        }
      }
      return {
        name,
        type,
        required,
        description: description || documentation.get(name) || "",
        default: defaultValue,
        control: kind && {
          kind,
          options:
            kind === "number"
              ? (contract?.modifiers?.[name]?.filter(
                  (value) => typeof value === "number",
                ) ?? options)
              : options,
          initial,
        },
        editor: contract?.editors?.[name],
        ...(required && initial === undefined && defaultValue === undefined
          ? { missingExample: true }
          : {}),
      };
    });
  const slots = meta.slots.map(({ name, type, description }) => ({
    name,
    type,
    description: contract?.slots?.[name] ?? description,
    initial: contract?.example?.slots?.[name],
  }));
  const events = meta.events.map(({ name, type, signature, description }) => ({
    name,
    type,
    signature,
    description,
  }));

  const propNames = new Set(props.map(({ name }) => name));
  const slotNames = new Set(slots.map(({ name }) => name));
  const stale = [
    ...new Set([
      ...Object.keys(contract?.example?.props ?? {}).filter(
        (key) => !propNames.has(key),
      ),
      ...Object.keys(contract?.example?.slots ?? {}).filter(
        (key) => !slotNames.has(key),
      ),
      ...Object.keys(contract?.slots ?? {}).filter(
        (key) => !slotNames.has(key),
      ),
      ...Object.keys(contract?.editors ?? {}).filter(
        (key) => !propNames.has(key),
      ),
      ...(contract?.matrix?.axes ?? []).filter((key) => !propNames.has(key)),
      ...(contract?.matrix?.excluded?.flatMap(({ match }) =>
        Object.keys(match).filter((key) => !propNames.has(key)),
      ) ?? []),
    ]),
  ];
  const models = events.flatMap(({ name }) => {
    const prop = name.startsWith("update:") && name.slice(7);
    return prop && propNames.has(prop) ? [{ prop, event: name }] : [];
  });
  const diagnostics = stale.length
    ? [`Устаревший контракт ${metadata}: ${stale.join(", ")}`]
    : undefined;
  return { name, contract, props, slots, events, models, diagnostics };
}
