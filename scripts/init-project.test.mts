// Тесты порядка инициализации.
//
//   node --test scripts/init-project.test.mts
//
// Проверяется не то, что buildAdoptionDocument возвращает missingTriggers — это
// доказано в adoption.test.mts, — а СЕМАНТИКА оркестрации: незаполненный ADR
// обязан останавливать инициализацию до первой записи, и `--dry-run` обязан
// сообщать о том же отказе. Предусловие, проверенное после половины мутаций,
// оставляет дерево ни шаблоном, ни проектом, а сухой прогон, не доходящий до
// проверки, отчитывается об успехе там, где настоящий запуск упадёт.
//
// Тест работает на ВРЕМЕННОМ минимальном шаблоне, а не на этом репозитории:
// проверка на живом дереве либо мутирует его, либо доказывает только зелёный
// случай. Фикстура содержит ровно то, что инициализация читает до первой
// записи, плюс файлы-маркеры, по которым видно, что записи не было.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { snapshot } from "./e2e/runtime.mts";

const SCRIPTS = dirname(fileURLToPath(import.meta.url));

const SOURCE_IDENTITY = {
  displayName: "Fixture Seed",
  slug: "fixtureseed",
  repositoryName: "fixture-monorepo",
  npmScope: "@fixtureseed",
  goModulePrefix: "fixtureseed",
};

const TARGET_ARGUMENTS = [
  "--display-name", "Acme",
  "--slug", "acme",
  "--repository-name", "acme-platform",
  "--npm-scope", "@acme",
  "--go-module-prefix", "example.com/acme",
  // Фикстура не git-репозиторий; флаг снимает только проверку чистого дерева.
  "--force",
];

function decision(id: string, { trigger }: { trigger?: string } = {}) {
  const триггер = trigger ? `- **Пересмотр в потомке:** ${trigger}` : "";

  return `# ADR-${id}: Демонстрационное решение ${id}

- **Статус:** accepted
- **Область:** \`demo/*\`
${триггер}

## Контекст
`;
}

function fixture(decisions: Readonly<Record<string, string>>) {
  const root = mkdtempSync(join(tmpdir(), "init-preflight-"));

  mkdirSync(join(root, "scripts"));
  for (const file of ["init-project.mts", "adoption.mts", "check-template-residue.mts", "template-identity.mts"]) {
    copyFileSync(join(SCRIPTS, file), join(root, "scripts", file));
  }
  writeFileSync(
    join(root, ".template.json"),
    JSON.stringify(
      { schemaVersion: 1, initialized: false, sourceIdentity: SOURCE_IDENTITY, projectIdentity: null },
      null,
      2,
    ),
  );

  mkdirSync(join(root, "docs", "decisions"), { recursive: true });
  for (const [file, content] of Object.entries(decisions)) {
    writeFileSync(join(root, "docs", "decisions", file), content);
  }

  // Маркеры двух мутаций: замены идентичности и разделения памяти.
  writeFileSync(join(root, "docs", "MARKER.md"), `# ${SOURCE_IDENTITY.npmScope}/web в ${SOURCE_IDENTITY.repositoryName}`);
  writeFileSync(join(root, "docs", "PROJECT_MEMORY.md"), "# Память проекта");

  return root;
}

function initialize(root: string, extra: readonly string[] = []) {
  return spawnSync(process.execPath, [join(root, "scripts", "init-project.mts"), ...TARGET_ARGUMENTS, ...extra], {
    encoding: "utf8",
  });
}

const VALID = { "0001-demo.md": decision("0001", { trigger: "появился второй сервис" }) };
const INVALID = { ...VALID, "0002-demo.md": decision("0002") };

test("инициализация сохраняет рецепты проверок и переименовывает конфиги", (t) => {
  const root = fixture(VALID);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "backend"));
  mkdirSync(join(root, "docs/conventions"));
  mkdirSync(join(root, "docs/proposals"));
  mkdirSync(join(root, ".claude"));
  const personal = JSON.stringify({ permissions: { allow: [`Bash(pnpm --filter ${SOURCE_IDENTITY.npmScope}/web test)`] } });
  writeFileSync(join(root, ".claude/settings.local.json"), personal);
  writeFileSync(join(root, ".claude/settings.json"), personal);
  writeFileSync(join(root, "backend/.golangci.yml"), `pkg: ${SOURCE_IDENTITY.goModulePrefix}/gotemplate\n`);
  writeFileSync(join(root, "docs/conventions/optional-quality.md"), `Проверки ${SOURCE_IDENTITY.npmScope}/web`);
  const extensions = ["mts", "mjs", "ps1"];
  for (const extension of extensions) {
    writeFileSync(join(root, "scripts", `example.${extension}`), `"${SOURCE_IDENTITY.npmScope}/web"\n`);
  }
  writeFileSync(join(root, "docs/proposals/idea.md"), "Предложение");
  writeFileSync(join(root, "docs/README.md"), "| [`proposals/`](proposals/) | Идеи, зафиксированные, но ещё не принятые |\n");
  const design = join(root, "frontend/applications/web/design");
  mkdirSync(join(design, "accepted"), { recursive: true });
  writeFileSync(join(design, "accepted.json"), "[]");
  writeFileSync(join(design, "accepted", "0.br"), "");
  writeFileSync(join(design, "catalog.ts"), "");
  const result = initialize(root);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(root, ".claude/settings.local.json"), "utf8"), personal);
  assert.match(readFileSync(join(root, ".claude/settings.json"), "utf8"), /@acme\/web/);
  assert.match(readFileSync(join(root, "backend/.golangci.yml"), "utf8"), /example\.com\/acme\/gotemplate/);
  assert.match(readFileSync(join(root, "docs/conventions/optional-quality.md"), "utf8"), /@acme\/web/);
  for (const extension of extensions) {
    assert.equal(readFileSync(join(root, "scripts", `example.${extension}`), "utf8"), '"@acme/web"\n');
  }
  assert.ok(!existsSync(join(root, "docs/proposals")));
  assert.deepEqual(readdirSync(design), ["catalog.ts"], "проект получил принятые макеты шаблона");
  assert.match(readFileSync(join(root, "docs/decisions/ADOPTION.md"), "utf8"), /pending/);
  writeFileSync(join(root, "backend/.golangci.yml"), `pkg: ${SOURCE_IDENTITY.goModulePrefix}/gotemplate\n`);
  const residue = spawnSync(process.execPath, [join(root, "scripts/check-template-residue.mts")], { encoding: "utf8" });
  assert.notEqual(residue.status, 0, "остаток идентичности должен отклоняться");
});

test("валидный набор унаследованных ADR проходит предусловие", (t) => {
  const root = fixture(VALID);
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const before = snapshot(root);
  const result = initialize(root, ["--dry-run"]);
  assert.equal(snapshot(root), before);

  assert.equal(result.status, 0, `инициализация отклонила валидный шаблон: ${result.stderr}`);
  assert.match(result.stdout, /будут изменены файлы/);
});

test("действующий ADR без условия останавливает инициализацию ДО первой мутации", (t) => {
  const root = fixture(INVALID);
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const before = snapshot(root);
  const result = initialize(root);
  assert.equal(snapshot(root), before);

  assert.equal(result.status, 1, "инициализация приняла ADR без условия пересмотра");
  assert.match(result.stderr, /Пересмотр в потомке/);
  assert.match(result.stderr, /0002-demo\.md/);

  // Главное утверждение: отказ произошёл раньше любой записи.
  assert.match(
    readFileSync(join(root, "docs", "MARKER.md"), "utf8"),
    /@fixtureseed/,
    "идентичность уже заменена: предусловие проверено после мутации",
  );
  assert.ok(existsSync(join(root, "docs", "PROJECT_MEMORY.md")), "память проекта уже разделена");
  assert.ok(!existsSync(join(root, "docs", "TEMPLATE_MEMORY.md")), "память шаблона уже создана");
  assert.ok(!existsSync(join(root, "docs", "decisions", "ADOPTION.md")), "ADOPTION.md записан несмотря на отказ");
});

// Сухой прогон существует, чтобы узнать исход НАСТОЯЩЕГО запуска. Успех там,
// где реальная инициализация остановится, — это не отчёт, а дезинформация.
test("--dry-run сообщает об отказе, а не отчитывается об успехе", (t) => {
  const root = fixture(INVALID);
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const before = snapshot(root);
  const result = initialize(root, ["--dry-run"]);
  assert.equal(snapshot(root), before);

  assert.equal(result.status, 1, "--dry-run прошёл на шаблоне, который настоящий запуск отвергает");
  assert.match(result.stderr, /Пересмотр в потомке/);
});

// То же правило для второй статической предпосылки. Здесь оно строже: без этой
// проверки инициализация останавливалась бы уже ПОСЛЕ удаления каталога.
test("нарушенная раскладка шаблона отвергается до удаления и до замен", (t) => {
  const root = fixture(VALID);
  t.after(() => rmSync(root, { recursive: true, force: true }));

  // Каталог предложений есть, а строки индекса, которую убирает инициализация,
  // в docs/README.md нет.
  mkdirSync(join(root, "docs", "proposals"));
  writeFileSync(join(root, "docs", "proposals", "idea.md"), "# Идея");
  writeFileSync(join(root, "docs", "README.md"), "# Документация");

  const before = snapshot(root);
  const result = initialize(root);
  assert.equal(snapshot(root), before);

  assert.equal(result.status, 1, "инициализация приняла шаблон с битым индексом");
  assert.match(result.stderr, /строка индекса/);
  assert.ok(
    existsSync(join(root, "docs", "proposals", "idea.md")),
    "предложения удалены до того, как отказ состоялся",
  );
  assert.match(
    readFileSync(join(root, "docs", "MARKER.md"), "utf8"),
    /@fixtureseed/,
    "идентичность заменена до того, как отказ состоялся",
  );
});
