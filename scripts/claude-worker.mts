import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const event = JSON.parse(readFileSync(0, "utf8"));
if (event?.hook_event_name !== "PreToolUse" || typeof event.tool_name !== "string" || !event.tool_name) {
  throw new Error("Ожидалось событие PreToolUse с именем инструмента");
}

const underAstra = process.env.ASTRA_CLAUDE_WORKER === "1";
const fileTools = ["Read", "Glob", "Grep", "Edit", "Write"];
const taskTools = ["TodoWrite", "TaskGet", "TaskList", "TaskUpdate"];

// Совпадения с назначением недостаточно. Допускаем только один прямой вызов
// тестового раннера без подстановок, обёрток и команд подготовки пакета.
function assignedTest(command: unknown) {
  if (
    typeof command !== "string" ||
    command !== process.env.CLAUDE_FOCUSED_TEST ||
    /[\r\n]/u.test(command)
  ) return false;

  if (/^node --test (?:scripts|frontend\/packages\/[\w-]+\/test)\/[\w-]+\.test\.mts$/u.test(command)) {
    return true;
  }
  if (/^go -C backend\/[\w-]+ test (?:-tags=integration )?\.\/[\w-]+(?:\/[\w-]+)* -run '\^Test\w+\$'$/u.test(command)) {
    return true;
  }

  const match = /^pnpm --dir frontend --filter (@[\w-]+\/([\w-]+)) exec vitest run (test\/(?:[\w-]+\/)*[\w.-]+\.test\.ts)$/u.exec(command);
  if (!match) return false;
  const [, name, id, file] = match;
  // После init-project меняется scope, а у нового приложения свой ID.
  return ["applications", "packages"].some((group) => {
    const dir = join(import.meta.dirname, "../frontend", group, id!);
    const manifest = join(dir, "package.json");
    return existsSync(manifest) && existsSync(join(dir, file!)) &&
      JSON.parse(readFileSync(manifest, "utf8")).name === name;
  });
}

// Пустой ответ сохраняет штатные разрешения Claude Code. Хук никогда
// не выдаёт разрешение от имени пользователя.
const tool = event.tool_name;
if (underAstra || event.agent_id) {
  const permitted = fileTools.includes(tool) || (!underAstra && (
    taskTools.includes(tool) ||
    (["Bash", "PowerShell"].includes(tool) && assignedTest(event.tool_input?.command))
  ));
  if (!permitted) {
    console.log(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: "Передай проверку координатору. Укажи изменённые файлы, команды и ожидаемый результат. Не повторяй вызов через другой инструмент.",
      },
    }));
  }
}
