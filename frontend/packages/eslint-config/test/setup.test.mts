import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { ESLint } from "eslint";

const cwd = fileURLToPath(
  new URL("../../../applications/web/", import.meta.url),
);
const vueFile = resolve(cwd, "app/app.vue");
const composableFile = resolve(cwd, "app/composables/useCharacterForm.ts");
const script = (body: string) =>
  `<script setup lang="ts">\n${body}\n</script>\n`;

test("script setup проверяет группы с учётом границ SFC и зависимостей", async () => {
  const lint = new ESLint({ cwd });
  const before = script(`import { computed as derive, ref } from "vue";
function reset() {}
const count = ref(0);
const value = derive(() => count.value);
watch(count, reset);`);
  const alias = script(`import { computed as derive } from "vue";
function reset() {}
const value = derive(() => 1);`);
  const regular = before.replace("<script setup", "<script");
  const foreign = script(`import { ref } from "./foreign";
function reset() {}
const value = ref(1);`);
  const macros = script(`defineEmits<{ change: [] }>();
defineProps<{ count: number }>();`);
  const valid = script(`const option = computed(() => "default");

const selected = ref(option.value);

function reset() {}

watch(selected, reset);`);
  for (const [source, expected] of [
    [before, 1],
    [alias, 1],
    [macros, 1],
    [regular, 0],
    [foreign, 0],
    [valid, 0],
  ] as const) {
    const [result] = await lint.lintText(source, { filePath: vueFile });
    assert.ok(result);
    assert.equal(result.fatalErrorCount, 0);
    const issues = result.messages.filter(
      ({ ruleId }) => ruleId === "setup/script-setup-order",
    );
    assert.equal(issues.length, expected);
    assert.ok(issues.every(({ fix }) => fix === undefined));
  }
});

test("script setup добавляет пустые строки, сохраняя комментарии и CRLF", async () => {
  const lint = new ESLint({
    cwd,
    fix: ({ ruleId }) => ruleId === "setup/script-setup-spacing",
  });
  const source =
    script(`const props = defineProps<{ count: number }>(); // счётчик
const emit = defineEmits<{ change: [] }>();
// Начальное значение
const count = ref(props.count);`);
  const expected = source.replace("// Начальное", "\n// Начальное");
  for (const lineEnding of ["\n", "\r\n"]) {
    const input = source.replaceAll("\n", lineEnding);
    const [result] = await lint.lintText(input, { filePath: vueFile });
    assert.ok(result);
    assert.equal(result.output, expected.replaceAll("\n", lineEnding));
    const [clean] = await lint.lintText(result.output, { filePath: vueFile });
    assert.ok(clean);
    assert.equal(clean.output, undefined);
  }
});

test("порядок композаблов учитывает ранний выход, скрытые имена и порядок подписок", async () => {
  const lint = new ESLint({ cwd });
  const source = `import { ref } from "vue";
export const useFlag = () => {
  function reset() {}
  const shown = ref(false);
  return { shown, reset };
};
export function useGuard(enabled: boolean) {
  function toggle() {}
  if (!enabled) return;
  const shown = ref(false);
  return { toggle, shown };
}
export function useForeign(ref: () => number) {
  function reset() {}
  const value = ref();
  return { value, reset };
}
export function useEffects() {
  watch(source, callback);
  const focus = useFocus();
  return focus;
}
export function useRegisteredEffect() {
  function read() { return count.value; }
  watch(source, read);
  const count = ref(0);
  return count;
}
`;
  for (const [input, filePath, line] of [
    [source, composableFile, 4],
    [script(source), vueFile, 5],
  ] as const) {
    const [result] = await lint.lintText(input, { filePath });
    assert.ok(result);
    assert.equal(result.fatalErrorCount, 0);
    assert.deepEqual(
      result.messages
        .filter(({ ruleId }) => ruleId === "setup/composable-order")
        .map((message) => [message.line, message.fix]),
      [[line, undefined]],
    );
  }
});
