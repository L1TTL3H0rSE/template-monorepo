#requires -Version 7.4
param(
    [Parameter(Mandatory)][ValidatePattern('^(?:[a-f0-9]{40}|[a-f0-9]{64})$')][string]$Revision,
    [Parameter(Mandatory)][scriptblock]$Checks
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if ($env:ASTRA_CLAUDE_WORKER -eq '1') { throw 'Финальные проверки выполняет координатор.' }
if (!$Checks.Ast.EndBlock.Statements.Count) { throw 'Укажи команды обязательных проверок.' }

function Assert-FinalRevision {
    if ((git rev-parse --show-prefix) -or (git rev-parse HEAD) -ne $Revision -or
        (git status --porcelain --untracked-files=normal)) {
        throw 'Для финала нужен корень чистой рабочей копии указанного коммита.'
    }
}

Assert-FinalRevision
# Worktree одного репозитория разделяют запись. Коммит с теми же файлами
# после rebase не требует второго полного запуска.
$directory = Join-Path (git rev-parse --path-format=absolute --git-common-dir) 'astra-regression'
$null = [IO.Directory]::CreateDirectory($directory)
$record = Join-Path $directory (git rev-parse "$Revision^{tree}")
try {
    $claim = [IO.File]::Open($record, 'CreateNew', 'Write', 'None')
    $claim.Dispose()
} catch [IO.IOException] {
    if (!(Test-Path -LiteralPath $record)) { throw }
    throw "Для этого дерева финальный прогон уже назначен. Проверь запись $record"
}

[IO.File]::WriteAllText($record, "running $Revision")
try {
    Push-Location
    try { & $Checks } finally { Pop-Location }
    Assert-FinalRevision
    [IO.File]::WriteAllText($record, "passed $Revision")
} catch {
    [IO.File]::WriteAllText($record, "failed $Revision")
    throw
}
