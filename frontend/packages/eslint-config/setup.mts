import type { TSESLint, TSESTree } from "@typescript-eslint/utils";
import type { AST } from "vue-eslint-parser";

const macros = [
  "defineOptions",
  "defineProps",
  "defineEmits",
  "defineSlots",
  "defineModel",
];
const state =
  /^(?:ref|shallowRef|customRef|reactive|shallowReactive|readonly|shallowReadonly|toRef|toRefs|storeToRefs|useState)$/;
const effects = new Set([
  "watch",
  "watchEffect",
  "watchPostEffect",
  "watchSyncEffect",
  "onBeforeMount",
  "onMounted",
  "onBeforeUpdate",
  "onUpdated",
  "onBeforeUnmount",
  "onUnmounted",
  "onActivated",
  "onDeactivated",
  "onErrorCaptured",
  "onRenderTracked",
  "onRenderTriggered",
  "onServerPrefetch",
  "onScopeDispose",
  "onWatcherCleanup",
  "onBeforeRouteLeave",
  "onBeforeRouteUpdate",
  "useEventListener",
  "useResizeObserver",
  "useIntersectionObserver",
  "useClickOutside",
]);
const useName = /^use[A-Z]/;
const groups = [
  "импорты",
  "типы",
  ...macros,
  "подключения",
  "состояние",
  "computed",
  "асинхронные данные",
  "функции",
  "асинхронные функции",
  "defineExpose",
  "эффекты",
];

function unwrap(node: TSESTree.Expression | null | undefined) {
  while (
    node?.type === "TSAsExpression" ||
    node?.type === "TSSatisfiesExpression" ||
    node?.type === "TSNonNullExpression"
  ) {
    node = node.expression;
  }
  return node;
}

function callName(source: TSESLint.SourceCode, call: TSESTree.CallExpression) {
  const callee = call.callee;
  const binding = callee.type === "MemberExpression" ? callee.object : callee;
  if (binding.type !== "Identifier") {
    return;
  }
  let scope: TSESLint.Scope.Scope | null = source.getScope(binding);
  while (scope && !scope.set.has(binding.name)) {
    scope = scope.upper;
  }
  const definition = scope?.set.get(binding.name)?.defs[0];
  if (definition && definition.type !== "ImportBinding") {
    return;
  }
  const importedFrom =
    definition?.parent.type === "ImportDeclaration"
      ? definition.parent.source.value
      : undefined;
  if (callee.type === "Identifier") {
    if (definition?.node.type === "ImportSpecifier" && importedFrom === "vue") {
      const imported = definition.node.imported;
      return imported.type === "Identifier" ? imported.name : imported.value;
    }
    if (
      definition &&
      (state.test(callee.name) || callee.name === "computed") &&
      !["vue", "pinia", "#app", "#imports"].includes(importedFrom ?? "")
    ) {
      return;
    }
    return callee.name;
  }
  if (
    definition?.node.type === "ImportNamespaceSpecifier" &&
    importedFrom === "vue" &&
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.property.type === "Identifier"
  ) {
    return callee.property.name;
  }
}

function phase(
  source: TSESLint.SourceCode,
  statement: TSESTree.Statement,
  setup: boolean,
) {
  const node =
    statement.type === "ExportNamedDeclaration"
      ? statement.declaration
      : statement;
  if (!node) {
    return;
  }
  if (node.type === "ImportDeclaration") {
    return "импорты";
  }
  if (
    node.type === "TSInterfaceDeclaration" ||
    node.type === "TSTypeAliasDeclaration"
  ) {
    return "типы";
  }
  const declaration =
    node.type === "VariableDeclaration" && node.declarations.length === 1
      ? node.declarations[0]
      : undefined;
  const expr = unwrap(
    declaration?.init ??
      (node.type === "ExpressionStatement" ? node.expression : null),
  );
  const callable = node.type === "FunctionDeclaration" ? node : expr;
  if (
    (callable?.type === "FunctionDeclaration" ||
      callable?.type === "ArrowFunctionExpression" ||
      callable?.type === "FunctionExpression") &&
    (declaration || callable === node)
  ) {
    return callable.async ? "асинхронные функции" : "функции";
  }
  const call = expr?.type === "AwaitExpression" ? unwrap(expr.argument) : expr;
  if (call?.type !== "CallExpression") {
    return;
  }
  const name = callName(source, call);
  if (!name) {
    return;
  }
  if (
    setup &&
    (macros.includes(name) ||
      name === "defineExpose" ||
      name === "withDefaults")
  ) {
    return name === "withDefaults" ? "defineProps" : name;
  }
  if (state.test(name)) {
    return "состояние";
  }
  if (name === "computed") {
    return "computed";
  }
  if (/^use(?:Lazy)?(?:AsyncData|Fetch)$/.test(name)) {
    return "асинхронные данные";
  }
  if (effects.has(name)) {
    return "эффекты";
  }
  if (name === "inject" || useName.test(name)) {
    return declaration || name === "useTemplateRef" || name === "useHead"
      ? "подключения"
      : "эффекты";
  }
}

function setupBody(source: TSESLint.SourceCode, program: TSESTree.Program) {
  const services = source.parserServices as {
    getDocumentFragment?(): AST.VDocumentFragment | null;
  };
  const setup = services
    ?.getDocumentFragment?.()
    ?.children.find(
      (node): node is AST.VElement =>
        node.type === "VElement" &&
        node.name === "script" &&
        node.startTag.attributes.some(
          (attr) => !attr.directive && attr.key.name === "setup",
        ),
    );
  if (!setup) {
    return [];
  }
  return program.body.filter(
    (node) =>
      node.range[0] >= setup.startTag.range[1] &&
      node.range[1] <= (setup.endTag?.range[0] ?? setup.range[1]),
  );
}

function checkOrder(
  context: Readonly<TSESLint.RuleContext<"order", []>>,
  statements: TSESTree.Statement[],
  setup: boolean,
) {
  const source = context.sourceCode;
  let preceding: { node: TSESTree.Statement; rank: number; group: string }[] =
    [];
  for (const node of statements) {
    const group = phase(source, node, setup);
    if (!group) {
      preceding = [];
      continue;
    }
    const rank = groups.indexOf(group);
    let before: string | undefined;
    for (let index = preceding.length - 1; index >= 0; index--) {
      const prior = preceding[index]!;
      // Зарегистрированный эффект может синхронно читать состояние через замыкание.
      if (prior.group === "эффекты" && rank < groups.indexOf("функции")) {
        break;
      }
      const referenced = source
        .getDeclaredVariables(prior.node)
        .some((binding) =>
          binding.references.some(
            ({ identifier }) =>
              identifier.range[0] >= node.range[0] &&
              identifier.range[0] < node.range[1],
          ),
        );
      if (referenced) {
        break;
      }
      if (prior.rank > rank) {
        before = prior.group;
      }
    }
    if (before) {
      context.report({
        node,
        messageId: "order",
        data: { group, before },
      });
    }
    preceding.push({ node, rank, group });
  }
}

const orderMeta: TSESLint.RuleModule<"order">["meta"] = {
  type: "suggestion",
  schema: [],
  messages: {
    order: "Блок «{{group}}» ставим перед «{{before}}».",
  },
};

const setupOrder: TSESLint.RuleModule<"order"> = {
  meta: orderMeta,
  create(context) {
    return {
      "Program:exit"(program) {
        checkOrder(context, setupBody(context.sourceCode, program), true);
      },
    };
  },
};

const setupSpacing: TSESLint.RuleModule<"spacing"> = {
  meta: {
    type: "layout",
    schema: [],
    fixable: "whitespace",
    messages: {
      spacing: "Разделите группы в script setup пустой строкой.",
    },
  },
  create(context) {
    const source = context.sourceCode;
    return {
      "Program:exit"(program) {
        const statements = setupBody(source, program);
        for (const [index, node] of statements.entries()) {
          const previous = statements[index - 1];
          const group = phase(source, node, true);
          if (!previous) {
            continue;
          }
          const previousGroup = phase(source, previous, true);
          if (
            !previousGroup ||
            !group ||
            previousGroup === group ||
            (macros.includes(previousGroup) && macros.includes(group))
          ) {
            continue;
          }
          const comments = source.getCommentsBefore(node);
          const leading =
            comments.find(
              (comment) => comment.loc.start.line > previous.loc.end.line,
            ) ?? node;
          const gap = leading.loc.start.line - previous.loc.end.line;
          if (gap > 1) {
            continue;
          }
          context.report({
            node,
            messageId: "spacing",
            fix(fixer) {
              if (gap !== 1) {
                return null;
              }
              const start = leading.range[0] - leading.loc.start.column;
              return fixer.insertTextBeforeRange(
                [start, start],
                source.text.includes("\r\n") ? "\r\n" : "\n",
              );
            },
          });
        }
      },
    };
  },
};

const composableOrder: TSESLint.RuleModule<"order"> = {
  meta: orderMeta,
  create(context) {
    return {
      "Program:exit"(program) {
        for (const statement of program.body) {
          const node =
            "declaration" in statement
              ? (statement.declaration ?? statement)
              : statement;
          if (
            node.type === "FunctionDeclaration" &&
            useName.test(node.id?.name ?? "")
          ) {
            checkOrder(context, node.body.body, false);
          }
          if (node.type === "VariableDeclaration") {
            for (const { id, init } of node.declarations) {
              const fn = unwrap(init);
              if (
                id.type === "Identifier" &&
                useName.test(id.name) &&
                (fn?.type === "ArrowFunctionExpression" ||
                  fn?.type === "FunctionExpression") &&
                fn.body.type === "BlockStatement"
              ) {
                checkOrder(context, fn.body.body, false);
              }
            }
          }
        }
      },
    };
  },
};

export default {
  meta: { name: "starter-setup" },
  rules: {
    "script-setup-order": setupOrder,
    "script-setup-spacing": setupSpacing,
    "composable-order": composableOrder,
  },
};
