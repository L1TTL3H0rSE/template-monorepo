import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test, type TestContext } from "node:test";

const root = resolve(import.meta.dirname, "..");
const settings = JSON.parse(readFileSync(join(root, ".claude/settings.json"), "utf8"));
const [rule] = settings.hooks.PreToolUse;
const [hook] = rule.hooks;
const focused = "node --test scripts/adoption.test.mts";

function temporary(t: TestContext) {
  const parent = realpathSync(tmpdir());
  const dir = mkdtempSync(join(parent, "claude checks "));
  t.after(() => {
    assert.equal(dirname(realpathSync(dir)), parent);
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function decision(tool: string, command = "", { astra = false, child = true, assigned = "", cwd = root } = {}) {
  const input = JSON.stringify({
    hook_event_name: "PreToolUse", tool_name: tool, tool_input: { command },
    agent_id: child ? "worker" : undefined,
  });
  const result = execFileSync(hook.command, hook.args.map((arg: string) => arg.replace("${CLAUDE_PROJECT_DIR}", cwd)), {
    env: { ...process.env, ASTRA_CLAUDE_WORKER: astra ? "1" : "", CLAUDE_FOCUSED_TEST: assigned },
    input, encoding: "utf8",
  });
  return result ? JSON.parse(result).hookSpecificOutput.permissionDecision : undefined;
}

test("PreToolUse сохраняет права родителя и блокирует обходы у сабагента", () => {
  assert.equal(rule.matcher, undefined);
  assert.equal(hook.onFailure, "block");
  assert.equal(decision("Bash", "git status", { child: false }), undefined);
  assert.equal(decision("Read"), undefined);
  assert.equal(decision("TaskUpdate"), undefined);
  for (const command of [
    "pnpm test", "node --test scripts/*.test.mts", "bash checks.sh", "go test ./...",
    "pnpm --dir frontend --filter @starter/web test", focused + " && pnpm test",
    focused + "\ngo test ./...", focused + " > log", "go -C backend/kit test ./pkg -run '.*'",
    "pnpm --dir frontend --filter @other/web exec vitest run test/unit/design-tools.test.ts",
  ]) {
    assert.equal(decision("Bash", command, { assigned: command }), "deny", command);
  }
  for (const tool of ["PowerShell", "Agent", "Task", "mcp__terminal__run", "WebFetch"]) {
    assert.equal(decision(tool, "pwsh -File checks.ps1"), "deny");
  }
});

test("только одно назначение ручного родителя передаётся штатной проверке прав", () => {
  for (const command of [
    focused,
    "node --test frontend/packages/design-catalog/test/accepted.test.mts",
    "go -C backend/gotemplate test ./internal/infra/services/example -run '^TestGetByIDReturnsView$'",
  ]) {
    assert.equal(decision("Bash", command, { assigned: command }), undefined);
    assert.equal(decision("PowerShell", command), "deny");
  }
  assert.equal(decision("Bash", focused, { assigned: "node --test scripts/other.test.mts" }), "deny");
});

test("переименованный frontend получает собственный точечный тест", (t) => {
  const cwd = temporary(t);
  const pkg = join(cwd, "frontend/applications/portal");
  mkdirSync(join(cwd, "scripts"));
  copyFileSync(join(root, "scripts/claude-worker.mts"), join(cwd, "scripts/claude-worker.mts"));
  mkdirSync(join(pkg, "test/unit"), { recursive: true });
  writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "@acme/portal" }));
  writeFileSync(join(pkg, "test/unit/form.test.ts"), "");
  const assigned = "pnpm --dir frontend --filter @acme/portal exec vitest run test/unit/form.test.ts";
  assert.equal(decision("PowerShell", assigned, { cwd, assigned }), undefined);
  const wrong = assigned.replace("@acme", "@another");
  assert.equal(decision("PowerShell", wrong, { cwd, assigned: wrong }), "deny");
});

test("у Astra даже корневой Claude не запускает назначенную команду", () => {
  for (const child of [false, true]) {
    const worker = { astra: true, child, assigned: focused };
    for (const tool of ["Bash", "PowerShell", "Agent", "mcp__tool", "TaskUpdate"]) {
      assert.equal(decision(tool, focused, worker), "deny");
    }
    for (const tool of ["Read", "Glob", "Grep", "Edit", "Write"]) {
      assert.equal(decision(tool, "", worker), undefined);
    }
  }
});

const shell = spawnSync("pwsh", ["-NoProfile", "-Command", "$PSVersionTable.PSVersion -ge [version]'7.4'"], { encoding: "utf8" });
const options = { skip: shell.stdout?.trim() === "True" ? false : "нужен PowerShell 7.4+" };
const env = Object.fromEntries(Object.entries(process.env)
  .filter(([name]) => !/^(?:GIT_|ANTHROPIC_|CLAUDE_|ASTRA_CLAUDE_WORKER)/iu.test(name)));

test("запуск через подписку ограничивает инструменты и не передаёт поручение при отказе", options, (t) => {
  const cwd = temporary(t);
  mkdirSync(join(cwd, "scripts"));
  mkdirSync(join(cwd, ".claude"));
  for (const file of ["scripts/Invoke-ClaudeWorker.ps1", "scripts/claude-worker.mts", ".claude/settings.json"]) {
    copyFileSync(join(root, file), join(cwd, file));
  }
  // Подмена внутри чистого pwsh. Ни авторизация, ни платный вызов не нужны.
  const run = (extra: NodeJS.ProcessEnv = {}) => spawnSync("pwsh", ["-NoProfile", "-Command", `
    function claude {
      if ($args[0] -eq 'auth') {
        return (@{loggedIn=$true;authMethod='claude.ai';apiProvider='firstParty';subscriptionType=$env:PLAN} | ConvertTo-Json)
      }
      ConvertTo-Json -Compress -InputObject @{ argv=$args; prompt=($input | Out-String).Trim() }
    }
    ./scripts/Invoke-ClaudeWorker.ps1 -TaskPrompt 'Задача (1) $value' -Model opus -Effort high
  `], { cwd, encoding: "utf8", env: { ...env, CLAUDE_CONFIG_DIR: cwd, PLAN: "max", ...extra } });
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const { argv, prompt } = JSON.parse(result.stdout);
  const option = (flag: string) => {
    assert.ok(argv.includes(flag), flag);
    return argv[argv.indexOf(flag) + 1];
  };
  assert.equal(prompt, "Задача (1) $value");
  assert.equal(option("--model"), "opus");
  assert.equal(option("--effort"), "high");
  assert.equal(option("--tools"), "Read,Glob,Grep,Edit,Write");
  assert.equal(option("--allowedTools"), option("--tools"));
  assert.equal(option("--permission-mode"), "dontAsk");
  assert.equal(option("--disallowedTools"), "mcp__*");
  assert.ok(argv.includes("--strict-mcp-config") && argv.includes("--no-chrome"));
  assert.deepEqual(JSON.parse(option("--mcp-config")), { mcpServers: {} });
  assert.equal(JSON.parse(option("--settings")).env.ASTRA_CLAUDE_WORKER, "1");
  for (const extra of [{ PLAN: "free" }, { ANTHROPIC_API_KEY: "fixture" }, { CLAUDE_CODE_USE_BEDROCK: "1" }, { ASTRA_CLAUDE_WORKER: "1" }]) {
    const denied = run(extra);
    assert.notEqual(denied.status, 0);
    assert.equal(denied.stdout.trim(), "");
  }
  writeFileSync(join(cwd, ".claude/settings.local.json"), '{"apiKeyHelper":"fixture"}');
  assert.notEqual(run().status, 0);
  writeFileSync(join(cwd, ".claude/settings.local.json"), '{"disableAllHooks":true}');
  assert.notEqual(run().status, 0);
  writeFileSync(join(cwd, ".claude/settings.local.json"), '{"env":{"ANTHROPIC_AUTH_TOKEN":"fixture"}}');
  assert.notEqual(run().status, 0);
});

test("одна полная проверка чистого дерева на все worktree, включая отказ", options, (t) => {
  const dir = temporary(t);
  const repo = join(dir, "repo");
  const other = join(dir, "other");
  const git = (...args: string[]) => execFileSync("git", [
    "-c", "core.hooksPath=" + join(dir, "no-hooks"), "-c", "user.email=fixture@example.invalid",
    "-c", "user.name=Fixture", ...args,
  ], { cwd: dir, env, encoding: "utf8" }).trim();
  git("init", "--quiet", repo);
  function commit(value: string) {
    writeFileSync(join(repo, "file"), value);
    git("-C", repo, "add", "file");
    git("-C", repo, "commit", "--quiet", "--no-gpg-sign", "-m", "fixture");
    return git("-C", repo, "rev-parse", "HEAD");
  }
  function run(cwd: string, revision: string, checks: string, worker = false) {
    return spawnSync("pwsh", ["-NoProfile", "-Command",
      "& $env:FINAL_SCRIPT -Revision $env:REVISION -Checks { " + checks + " }"], {
      cwd, encoding: "utf8",
      env: { ...env, ASTRA_CLAUDE_WORKER: worker ? "1" : "", REVISION: revision,
        FINAL_SCRIPT: join(root, "scripts/Invoke-FinalRegression.ps1") },
    });
  }
  const status = () => readFileSync(join(repo, ".git/astra-regression", git("-C", repo, "rev-parse", "HEAD^{tree}")), "utf8");
  const first = commit("first");
  git("-C", repo, "worktree", "add", "--quiet", "--detach", other);
  assert.notEqual(run(repo, first, "node -v", true).status, 0);
  assert.notEqual(run(repo, "HEAD", "node -v").status, 0);
  assert.notEqual(run(repo, first, "").status, 0);
  const pass = run(repo, first, "node -v");
  assert.equal(pass.status, 0, pass.stderr);
  assert.equal(status(), "passed " + first);
  assert.notEqual(run(other, first, "node -v").status, 0);
  git("-C", repo, "commit", "--allow-empty", "--no-gpg-sign", "--quiet", "-m", "same tree");
  assert.notEqual(run(repo, git("-C", repo, "rev-parse", "HEAD"), "node -v").status, 0);
  assert.equal(status(), "passed " + first);
  const second = commit("second");
  assert.notEqual(run(repo, first, "node -v").status, 0);
  writeFileSync(join(repo, "file"), "dirty");
  assert.notEqual(run(repo, second, "node -v").status, 0);
  writeFileSync(join(repo, "file"), "second");
  assert.notEqual(run(repo, second, "node -e 'process.exit(31)'").status, 0);
  assert.equal(status(), "failed " + second);
  assert.notEqual(run(repo, second, "node -v").status, 0);
  const third = commit("third");
  assert.notEqual(run(repo, third, "Set-Content file unexpected").status, 0);
  assert.equal(status(), "failed " + third);
});
