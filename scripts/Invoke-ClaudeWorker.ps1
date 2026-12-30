#requires -Version 7.4
param(
    [Parameter(Mandatory)][ValidateNotNullOrWhiteSpace()][string]$TaskPrompt,
    [Parameter(Mandatory)][ValidateSet('opus', 'sonnet')][string]$Model,
    [Parameter(Mandatory)][ValidateSet('medium', 'high')][string]$Effort
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

if ($env:ASTRA_CLAUDE_WORKER -eq '1') { throw 'Исполнитель не делегирует работу.' }
if ((Get-Location).Path -ne (Split-Path -Parent $PSScriptRoot) -or
    !(Test-Path -LiteralPath 'scripts/claude-worker.mts' -PathType Leaf)) {
    throw 'Запусти из корня рабочей копии с хуком Claude Code.'
}
$project = Get-Content -LiteralPath '.claude/settings.json' -Raw | ConvertFrom-Json
$guard = $project.hooks.PreToolUse | Where-Object { !$_.matcher } |
    ForEach-Object { $_.hooks } | Where-Object {
        $_.type -ceq 'command' -and $_.command -ceq 'node' -and $_.onFailure -ceq 'block' -and
        $_.args.Count -eq 1 -and $_.args[0] -ceq '${CLAUDE_PROJECT_DIR}/scripts/claude-worker.mts'
    }
if (!$guard -or $project.disableAllHooks) { throw 'Проверь PreToolUse в .claude/settings.json.' }

# Проверяем имена переключателей, не выводим значения или данные учётной записи.
$provider = '^(ANTHROPIC_(API_KEY|AUTH_TOKEN|BASE_URL)|CLAUDE_CODE_USE_)'
if (Get-ChildItem Env: | Where-Object Name -Match $provider) {
    throw 'Перед подписочным запуском проверь переменные API и провайдера.'
}
$configDir = $env:CLAUDE_CONFIG_DIR ? $env:CLAUDE_CONFIG_DIR : (Join-Path $HOME '.claude')
foreach ($path in @((Join-Path $configDir 'settings.json'), '.claude/settings.json', '.claude/settings.local.json')) {
    if (!(Test-Path -LiteralPath $path)) { continue }
    try {
        $settings = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json -AsHashtable
    } catch {
        throw "Не удалось прочитать настройки Claude Code в $path"
    }
    if ($settings.apiKeyHelper -or $settings.env.Keys -match $provider -or $settings.disableAllHooks) {
        throw 'Проверь apiKeyHelper, провайдера и включение хуков в настройках Claude Code.'
    }
}
$auth = claude auth status --json | ConvertFrom-Json
if (!$auth.loggedIn -or $auth.authMethod -ne 'claude.ai' -or $auth.apiProvider -ne 'firstParty' -or
    $auth.subscriptionType -notin 'pro', 'max', 'team', 'enterprise') {
    throw 'Подписочный вход Claude Code не подтверждён.'
}

$tools = 'Read,Glob,Grep,Edit,Write'
$TaskPrompt | claude -p --model $Model --effort $Effort --tools $tools --allowedTools $tools `
    --permission-mode dontAsk --strict-mcp-config --mcp-config '{"mcpServers":{}}' `
    --disallowedTools 'mcp__*' --no-chrome --settings '{"env":{"ASTRA_CLAUDE_WORKER":"1"}}' `
    --append-system-prompt 'Ты исполнитель Astra. Пиши код и тестовые случаи в назначенных файлах. Верни список правок, команды проверок и ожидаемый результат. Astra запускает проверки и интегрирует результат.' `
    --output-format stream-json --verbose
