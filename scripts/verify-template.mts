// Сквозная проверка только зафиксированного дерева; исходный checkout не меняется.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { Blocked, command, freePort, launch, npmCommand, ready, removeOwned, snapshot, snapshotScriptExtension, stop, type CommandOptions, type RunningProcess } from "./e2e/runtime.mts";
import { smokeDemoDesign } from "./e2e/design.mts";
import { smokeDesignFeedback } from "./e2e/design-feedback.mts";
import { smokeDesignReference } from "./e2e/design-reference.mts";
import { smokeDesignDev, smokeIndependentApplications, smokeRenamedApplication } from "./e2e/design-dev.mts";
import { smokeDesignMcp } from "./e2e/design-mcp.mts";
import { smoke, smokeDesignInspector, smokeOpenDesignDevTools } from "./e2e/browser.mts";
import { addOrdersService, verifyServices } from "./e2e/services.mts";
import { goModules } from "./check-go.mts";
import { readTemplateMetadata, type Identity, type TemplateMetadata } from "./template-identity.mts";

type Status = "passed" | "failed" | "blocked";
type Interruption = "SIGINT" | "SIGTERM" | "timeout";

interface Stage {
  id: string;
  status: Status | "not-run";
  startedAt?: string;
  finishedAt?: string;
  details?: unknown;
  error?: string;
  resource?: { container: string; label: string };
}

export interface VerificationReport {
  schemaVersion: 1;
  ref: string;
  profile: string;
  output: string;
  workspace: string;
  startedAt: string;
  finishedAt?: string;
  stages: Stage[];
  interrupted?: Interruption;
  status?: Status;
  commit?: string;
  node?: string;
  go?: string;
}

interface Manifest {
  name: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

type GoCommand = (module: string, args: string[], stage: string) => Promise<string>;
type LogPath = (stage: string) => string;
type Chromium = Parameters<typeof smoke>[0];
type Axe = Parameters<typeof smokeDemoDesign>[2];

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({ options: {
  ref: { type: "string", default: "HEAD" },
  profile: { type: "string", default: "all" },
  "output-dir": { type: "string" },
  "timeout-ms": { type: "string", default: "3600000" },
  help: { type: "boolean" },
} });
if (values.help) {
  console.log("node scripts/verify-template.mts [--ref COMMIT] [--profile all|mock|live-local|identity] [--output-dir NEW_DIRECTORY] [--timeout-ms 3600000]");
  process.exit(0);
}
assert.ok(["all", "mock", "live-local", "identity"].includes(values.profile), "неизвестный профиль");
const frontendEnabled = ["all", "mock"].includes(values.profile);
const liveEnabled = ["all", "live-local"].includes(values.profile);
const timeoutMs = Number(values["timeout-ms"]);
assert.ok(Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 2_147_483_647, "timeout-ms должен быть положительным целым <= 2147483647");
// mkdir без recursive запрещает перезапись чужого отчёта, в том числе параллельно.
const output = values["output-dir"] ? resolve(values["output-dir"]) : join(tmpdir(), `template-report-${randomUUID()}`);
const outputRelative = relative(root, output);
assert.ok(isAbsolute(outputRelative) || outputRelative === ".." || outputRelative.startsWith(`..${sep}`), "отчёт должен быть вне исходного checkout");
mkdirSync(output);
const workspace = mkdtempSync(join(tmpdir(), "template-e2e-"));
const report: VerificationReport = { schemaVersion: 1, ref: values.ref, profile: values.profile, output, workspace, startedAt: new Date().toISOString(), stages: [] };
const aborter = new AbortController();
const interrupt = (reason: Interruption) => { report.interrupted = reason; aborter.abort(); };
const onInt = () => interrupt("SIGINT");
const onTerm = () => interrupt("SIGTERM");
process.on("SIGINT", onInt);
process.on("SIGTERM", onTerm);
const deadline = setTimeout(() => interrupt("timeout"), timeoutMs);
const signal = aborter.signal;
const run = (cmd: string, args: string[], options: CommandOptions = {}) => command(cmd, args, { cwd: workspace, signal, ...options });
const save = () => {
  const file = join(output, "report.json");
  writeFileSync(`${file}.tmp`, JSON.stringify(report, null, 2) + "\n");
  renameSync(`${file}.tmp`, file);
};
function register(id: string) {
  const record: Stage = { id, status: "not-run" };
  report.stages.push(record);
  return record;
}
async function stage(record: Stage, action: () => unknown, enabled = true) {
  if (!enabled || signal.aborted) { save(); return false; }
  record.startedAt = new Date().toISOString();
  console.log(`[${record.id}] start`);
  save();
  try { record.details = await action(); record.status = "passed"; }
  catch (error) { record.status = error instanceof Blocked ? "blocked" : "failed"; record.error = error instanceof Error ? error.stack : String(error); }
  record.finishedAt = new Date().toISOString();
  save();
  console.log(`[${record.id}] ${record.status}${record.error ? `: ${record.error.split("\n")[0]}` : ""}`);
  return record.status === "passed";
}
const source = register("source");
const tests = register("template-tests");
const tools = register("tools-install");
const browser = register("browser-install");
const docker = register("docker");
const toolchain = register("go-toolchain");
const names = ["acme", "overlap"];
const projectSteps = [
  "copy", "initialize", "consistency", "project-tests", "install", "opendesign-dev-browser", "documented-dev", "build:local", "lint", "typecheck", "test", "web-build", "opendesign", "opendesign-browser", "opendesign-feedback-browser", "opendesign-reference", "opendesign-two-apps",
  "orders-fixture", "go-build", "go-vet", "go-test", "go-lint", "orders-test-failure", "compose-services",
  "repository-check", "go-lint-fixtures", "documentation", "mock-browser", "postgres", "backend-build", "migrations", "api", "opendesign-clean-consumer", "cleanup",
] as const;
type ProjectStages = Record<(typeof projectSteps)[number], Stage>;
const projects: { name: string; steps: ProjectStages; identity?: Identity }[] = names.map(name => ({
  name,
  steps: Object.fromEntries(projectSteps.map(step => [step, register(`${name}/${step}`)])) as ProjectStages,
}));
const cleanup = register("cleanup");
let pnpm: string;
let chromium: Chromium;
let axe: Axe;
let sourceMetadata: TemplateMetadata;
let sourceIdentity: Identity | undefined;
let sourceStatus: string | undefined;
let scriptExtension: ReturnType<typeof snapshotScriptExtension>;
try {
  const sourceOK = await stage(source, async () => {
    report.commit = await run("git", ["rev-parse", "--verify", "--end-of-options", `${values.ref}^{commit}`], { cwd: root });
    sourceStatus = await command("git", ["status", "--porcelain=v1", "--untracked-files=all"], { cwd: root });
    const canonical = join(workspace, "source");
    await clone(canonical);
    scriptExtension = snapshotScriptExtension(canonical);
    sourceMetadata = readTemplateMetadata(canonical);
    assert.equal(sourceMetadata.initialized, false, "нужен commit чистого шаблона");
    sourceIdentity = sourceMetadata.sourceIdentity;
    report.node = process.version;
    return { commit: report.commit, sourceStatus };
  });
  await stage(tests, () => run(process.execPath, ["--test", `scripts/*.test${scriptExtension}`, `scripts/e2e/runtime.test${scriptExtension}`], {
    cwd: join(workspace, "source"), log: join(output, "template-tests.log"),
  }), sourceOK);
  const toolsOK = await stage(tools, async () => {
    const dir = join(workspace, "tools");
    mkdirSync(dir);
    for (const file of ["package.json", "package-lock.json"]) cpSync(join(workspace, "source/scripts/e2e", file), join(dir, file));
    const [npm, prefix] = npmCommand();
    await run(npm, [...prefix, "ci", "--no-audit", "--no-fund"], { cwd: dir, log: join(output, "tools-install.log") });
    pnpm = join(dir, "node_modules/pnpm/bin/pnpm.cjs");
    const version = await run(process.execPath, [pnpm, "--version"], { cwd: join(workspace, "source/frontend") });
    assert.equal(`pnpm@${version}`, JSON.parse(readFileSync(join(workspace, "source/frontend/package.json"), "utf8")).packageManager);
    // Playwright читает путь при импорте, а не при launch.
    process.env.PLAYWRIGHT_BROWSERS_PATH ||= join(workspace, "browsers");
    ({ AxeBuilder: axe } = await import(pathToFileURL(join(dir, "node_modules/@axe-core/playwright/dist/index.mjs")).href) as { AxeBuilder: Axe });
    ({ chromium } = await import(pathToFileURL(join(dir, "node_modules/playwright/index.mjs")).href) as { chromium: Chromium });
    return { pnpm: version };
  }, sourceOK && frontendEnabled);
  const browserOK = await stage(browser, async () => {
    await run(process.execPath, [join(workspace, "tools/node_modules/playwright/cli.js"), "install", "chromium"], {
      env: { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH }, log: join(output, "browser-install.log"),
    });
    try { const probe = await chromium.launch({ headless: true }); await probe.close(); }
    catch (error) {
      if (error instanceof Error && /missing dependencies|error while loading shared libraries/i.test(error.message)) throw new Blocked(error.message);
      throw error;
    }
  }, toolsOK);
  const dockerOK = await stage(docker, async () => {
    try {
      const version = await run("docker", ["info", "--format", "{{.ServerVersion}}"], { timeout: 30_000 });
      // Docker 25 может вернуть exit 0 и пустой stdout при недоступном daemon.
      if (!/^\d+\.\d+\.\d+/.test(version)) throw new Error("docker info не вернул версию сервера");
      return version;
    }
    catch (error) { throw new Blocked(`Docker недоступен: ${error instanceof Error ? error.message : String(error)}`); }
  }, sourceOK && liveEnabled);
  const goOK = await stage(toolchain, async () => {
    report.go = await run("go", ["version"], { env: { GOTOOLCHAIN: "local" } });
    return report.go;
  }, sourceOK && values.profile !== "identity");

  for (const project of projects) {
    const { steps, name } = project;
    const dir = join(workspace, name === "overlap" ? "project with spaces" : "project");
    const target = name === "acme" ? {
      displayName: "Acme Verification", slug: "acme-check", repositoryName: "acme-platform", npmScope: "@acme-check", goModulePrefix: "example.com/acme-platform",
    } : {
      displayName: `${sourceIdentity?.displayName} Next`, slug: `${sourceIdentity?.slug}-next`,
      repositoryName: `${sourceIdentity?.repositoryName}-next`, npmScope: `${sourceIdentity?.npmScope}-next`,
      goModulePrefix: `example.com/${sourceIdentity?.goModulePrefix}-next`,
    };
    project.identity = target;
    const log: LogPath = step => join(output, `${name}-${step.replaceAll(":", "-")}.log`);
    const node = (args: string[], options: CommandOptions = {}) => run(process.execPath, args, { cwd: dir, ...options });
    const front = (args: string[], step: string) => node([pnpm, ...args], {
      cwd: join(dir, "frontend"), env: { CI: "true", NUXT_PUBLIC_API_PROVIDER: "mock" }, log: log(step),
    });
    const go: GoCommand = (module, args, step) => run("go", args, {
      cwd: join(dir, "backend", module), env: { GOWORK: "off", GOTOOLCHAIN: "local", GOFLAGS: "-mod=readonly" }, log: log(step),
    });
    const copied = await stage(steps.copy, () => clone(dir), sourceOK);
    const initialized = await stage(steps.initialize, async () => {
      const args = [`scripts/init-project${scriptExtension}`, ...Object.entries(target).flatMap(([key, value]) => ["--" + key.replace(/[A-Z]/g, c => "-" + c.toLowerCase()), value])];
      const initial = snapshot(dir);
      await node([...args, "--dry-run"], { log: log("dry-run") });
      assert.equal(snapshot(dir), initial, "dry-run изменил файлы");
      for (const invalid of [["--npm-scope", "invalid"], ["--go-module-prefix", "has spaces"], ["--unknown"]]) {
        await node([...args, "--force", ...invalid], { expected: 1, log: log("invalid-rejection") });
        assert.equal(snapshot(dir), initial, "невалидные аргументы изменили файлы");
      }
      const marker = join(dir, "unrelated.bin");
      writeFileSync(marker, Buffer.from([0, 127, 255]));
      const dirty = snapshot(dir);
      await node(args, { expected: 1, log: log("dirty-rejection") });
      assert.equal(snapshot(dir), dirty, "отказ на грязном дереве изменил файлы");
      await node([...args, "--force"], { log: log("initialize") });
      assert.deepEqual(readFileSync(marker), Buffer.from([0, 127, 255]));
      const after = snapshot(dir);
      for (const flags of [[], ["--force"], ["--dry-run"], ["--force", "--dry-run"]]) {
        await node([...args, ...flags], { expected: 1, log: log("repeat-rejection") });
        assert.equal(snapshot(dir), after, "повторная инициализация изменила файлы");
      }
      await node([`scripts/check-template-residue${scriptExtension}`], { log: log("residue") });
    }, copied);
    const consistent = await stage(steps.consistency, () => consistency(dir, target), initialized);
    await stage(steps["repository-check"], () => node([`scripts/check-repository${scriptExtension}`], { log: log("repository-check") }), consistent);
    await stage(steps["project-tests"], () => node(["--test", `scripts/*.test${scriptExtension}`], { log: log("project-tests") }), consistent);
    const installed = await stage(steps.install, () => front(["install", "--frozen-lockfile"], "install"), consistent && toolsOK);
    await stage(steps["opendesign-dev-browser"], async () => {
      const workspace = join(dir, "frontend");
      for (const name of ["shared", "api", "components", "design-catalog"]) {
        assert.ok(!existsSync(join(workspace, "packages", name, "dist")), `ожидалась чистая копия без dist у ${name}`);
      }
      return smokeDesignDev(chromium, workspace, signal);
    }, installed && browserOK);
    await stage(steps["documented-dev"], async () => {
      const port = await freePort();
      const proc = launch(process.execPath, [pnpm, "dev", "--host", "127.0.0.1", "--port", String(port)], {
        cwd: join(dir, "frontend"), env: { NUXT_PUBLIC_API_PROVIDER: "mock", NUXT_PUBLIC_OPENDESIGN_PROJECT_URL: "https://design.example/projects/test", CI: "true" }, log: log("documented-dev"),
      });
      try {
        await ready(`http://127.0.0.1:${port}`, proc, signal);
        const origin = `http://127.0.0.1:${port}`;
        const response = await fetch(origin + "/characters", { signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) });
        assert.equal(response.status, 200);
        assert.match(await response.text(), /<div id="__nuxt"><\/div>/u);
        if (browserOK) {
          await smokeOpenDesignDevTools(chromium, origin);
          await smokeDesignInspector(chromium, origin, target.displayName);
        }
        const mcp = browserOK && await smokeDesignMcp(chromium, join(dir, "frontend"), pnpm, origin, signal);
        return { command: "pnpm dev", port, mcp };
      } finally { await stop(proc); }
    }, installed);
    const built = await stage(steps["build:local"], () => front(["build:local"], "build-local"), installed);
    for (const step of ["lint", "typecheck", "test"] as const) await stage(steps[step], () => front([step], step), built);
    const web = await stage(steps["web-build"], () => front(["--filter", `${target.npmScope}/web`, "build"], "web-build"), built);
    const design = await stage(steps.opendesign, () => front(["design:export", "--app", "web"], "opendesign"), built);
    await stage(steps["opendesign-browser"], () =>
      smokeDemoDesign(chromium, join(dir, "frontend"), axe, join(output, `${project.name}-design`), signal),
    design && browserOK);
    await stage(steps["opendesign-feedback-browser"], () => smokeDesignFeedback(chromium, dir, log, signal), design && web && browserOK && goOK);
    await stage(steps["opendesign-reference"], () => smokeDesignReference(join(dir, "frontend"), front, node, log), design && browserOK);
    await stage(steps["go-lint-fixtures"], () => node([`scripts/test-go-lint${scriptExtension}`], { log: log("go-lint-fixtures") }), consistent && goOK);
    const fixture = await stage(steps["orders-fixture"], () => addOrdersService(dir), liveEnabled && consistent && goOK && dockerOK);
    const checkGo = existsSync(join(dir, "scripts/check-go.mts")) ? "scripts/check-go.mts" : join(root, "scripts/check-go.mts");
    for (const check of ["build", "vet", "test", "lint"] as const) {
      await stage(steps[`go-${check}`], async () => {
        await node([checkGo, check], { log: log(`go-${check}`) });
        return { modules: goModules(dir) };
      }, consistent && goOK);
    }
    await stage(steps["orders-test-failure"], async () => {
      const broken = join(dir, "backend/goorders/cmd/app/verification_test.go");
      writeFileSync(broken, 'package main\nimport "testing"\nfunc TestOrdersVerification(t *testing.T) { t.Fatal("orders test detected") }\n', { flag: "wx" });
      try {
        const failure = await node([checkGo, "test"], { expected: 1 });
        assert.ok(failure.includes("orders test detected"), failure);
      } finally { rmSync(broken); }
    }, fixture);
    await stage(steps.documentation, async () => {
      const docs = readFileSync(join(dir, "docs/conventions/checks.md"), "utf8");
      for (const cmd of ["pnpm build:local", "pnpm lint", "pnpm typecheck", "pnpm test", "pnpm build:opendesign", "go build ./...", "go vet ./...", "go test ./..."]) assert.ok(docs.includes(cmd), `документация потеряла ${cmd}`);
      const readme = readFileSync(join(dir, "README.md"), "utf8");
      assert.match(readme, /^pnpm dev(?:\s|$)/mu);
      assert.match(readme, /cp \.env\.example \.env[^\n]*\r?\n(?:[^\n]*\n)*?go run \.\/cmd\/app/);
      await go("gotemplate", ["run", "github.com/magefile/mage", "-l"], "mage-list");
      await go("gotemplate", ["run", "github.com/magefile/mage", "lint"], "mage-lint");
      return { commands: "Команды проверок выполнены отдельными этапами; Magefile с build tag скомпилирован и lint выполнен." };
    }, consistent && goOK);
    await stage(steps["mock-browser"], async () => {
      const port = await freePort();
      const proc = launch(process.execPath, [".output/server/index.mjs"], {
        cwd: join(dir, "frontend/applications/web"), env: { HOST: "127.0.0.1", PORT: String(port), NUXT_PUBLIC_API_PROVIDER: "mock", NUXT_PUBLIC_OPENDESIGN_PROJECT_URL: "https://design.example/projects/test" }, log: log("mock-server"),
      });
      try {
        await ready(`http://127.0.0.1:${port}`, proc, signal);
        await smoke(chromium, `http://127.0.0.1:${port}`, target.displayName, join(output, `${name}-browser`), signal);
        return { port, viewports: [1365, 390], flow: "главная → список → создание → поиск → удаление → reload" };
      } finally { await stop(proc); }
    }, web && browserOK);
    if (liveEnabled && consistent && dockerOK && goOK) await live(dir, steps, go, log);
    else if (liveEnabled && consistent && !dockerOK) {
      steps.postgres.status = "blocked";
      steps.postgres.error = "Профиль требует доступного Docker; общая БД не используется.";
      save();
    }
    await stage(steps["compose-services"], () => verifyServices(dir, log("compose-services"), signal, frontendEnabled ? chromium : undefined), fixture && (!frontendEnabled || browserOK));
    await stage(steps["opendesign-two-apps"], () =>
      smokeIndependentApplications(chromium, join(dir, "frontend"), pnpm, front, signal),
    name === "acme" && built && browserOK);
    await stage(steps["opendesign-clean-consumer"], () =>
      smokeRenamedApplication(chromium, join(dir, "frontend"), pnpm, front, signal),
    name === "overlap" && built && browserOK);
    await stage(steps.cleanup, () => { removeOwned(workspace, dir); assert.ok(!existsSync(dir)); }, copied && !signal.aborted && steps.cleanup.status !== "failed");
  }
} catch (error) {
  const fatal = register("fatal");
  fatal.status = "failed";
  fatal.error = error instanceof Error ? error.stack : String(error);
} finally {
  // Cleanup выполняется и после SIGINT/SIGTERM; прерванные этапы не становятся pass.
  const wasAborted = signal.aborted;
  cleanup.startedAt = new Date().toISOString();
  try {
    removeOwned(tmpdir(), workspace);
    assert.ok(!existsSync(workspace));
    if (sourceStatus !== undefined) assert.equal(await command("git", ["status", "--porcelain=v1", "--untracked-files=all"], { cwd: root }), sourceStatus, "исходный checkout изменился во время прогона");
    cleanup.status = "passed";
  } catch (error) { cleanup.status = "failed"; cleanup.error = error instanceof Error ? error.stack : String(error); }
  cleanup.finishedAt = new Date().toISOString();
  report.finishedAt = new Date().toISOString();
  report.status = report.stages.some(s => s.status === "failed") || wasAborted ? "failed" : report.stages.some(s => s.status === "blocked") ? "blocked" : "passed";
  save();
  console.log(`Отчёт: ${join(output, "report.json")} (${report.status})`);
  process.exitCode = report.status === "passed" ? 0 : report.status === "blocked" ? 2 : 1;
  clearTimeout(deadline);
  process.removeListener("SIGINT", onInt);
  process.removeListener("SIGTERM", onTerm);
}

async function clone(dir: string) {
  assert.ok(report.commit);
  await run("git", ["clone", "--no-local", "--no-checkout", "--quiet", root, dir]);
  await run("git", ["-c", "core.autocrlf=false", "checkout", "--detach", "--quiet", report.commit], { cwd: dir });
  await run("git", ["config", "core.autocrlf", "false"], { cwd: dir });
  assert.equal(await run("git", ["status", "--porcelain"], { cwd: dir }), "");
  assert.ok(!existsSync(join(dir, ".git/objects/info/alternates")), "clone зависит от исходного object store");
}

function consistency(dir: string, target: Identity) {
  const metadata = readTemplateMetadata(dir);
  assert.equal(metadata.initialized, true);
  assert.deepEqual(metadata.sourceIdentity, sourceIdentity);
  assert.deepEqual(metadata.projectIdentity, target);
  assert.deepEqual(metadata.demo, sourceMetadata.demo);
  const packages = ["frontend", ...["packages", "applications"].flatMap(group => readdirSync(join(dir, "frontend", group)).map(name => `frontend/${group}/${name}`))];
  const manifests: Manifest[] = packages.map(path => JSON.parse(readFileSync(join(dir, path, "package.json"), "utf8")));
  const packageNames = new Set(manifests.map(pkg => pkg.name));
  assert.ok(packageNames.size >= 6);
  for (const pkg of manifests) {
    assert.ok(pkg.name.startsWith(`${target.npmScope}/`), pkg.name);
    for (const [dep, version] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) {
      if (version.startsWith("workspace:")) assert.ok(packageNames.has(dep), `${pkg.name}: ${dep}`);
    }
  }
  const modules = goModules(dir);
  for (const module of modules) {
    assert.equal(readFileSync(join(dir, "backend", module, "go.mod"), "utf8").split(/\r?\n/)[0], `module ${target.goModulePrefix}/${module}`);
  }
  const config = readFileSync(join(dir, "frontend/applications/web/nuxt.config.ts"), "utf8");
  assert.ok(config.includes(`title: "${target.displayName}"`));
  assert.ok(config.includes(`${target.npmScope}/components/styles`));
  assert.ok(existsSync(join(dir, "docs/conventions/optional-quality.md")));
  assert.ok(readFileSync(join(dir, "backend/.golangci.yml"), "utf8").includes(`${target.goModulePrefix}/gotemplate`));
  const adoption = readFileSync(join(dir, "docs/decisions/ADOPTION.md"), "utf8");
  const rows = adoption.split("\n").filter(line => /^\| \[\d{4}\]/.test(line));
  assert.ok(rows.length > 0, "пустая таблица принятия ADR");
  for (const row of rows) assert.ok(row.includes("pending"), row);
  assert.ok(existsSync(join(dir, "backend/gotemplate/internal/infra/services/example")));
  assert.ok(existsSync(join(dir, "frontend/applications/web/app/contracts/character.ts")));
  return { packages: [...packageNames], modules, inheritedADR: rows.length };
}

async function live(dir: string, steps: ProjectStages, go: GoCommand, log: LogPath) {
  const container = `template-e2e-${randomUUID()}`;
  const password = randomUUID();
  let proc: RunningProcess | undefined;
  steps.postgres.resource = { container, label: `template-e2e=${container}` };
  save();
  try {
    const pg = await stage(steps.postgres, async () => {
      // Намеренно без compose up: только свой контейнер, tmpfs и ephemeral port.
      const compose: { services: { postgres: { image: string }; gotemplate: { environment: { DB_NAME: string } } } } =
        JSON.parse(await run("docker", ["compose", "-f", join(dir, "docker-compose.yml"), "config", "--format", "json"]));
      const image = compose.services.postgres.image;
      assert.equal(compose.services.gotemplate.environment.DB_NAME, sourceMetadata.demo?.backendReferenceService);
      try { await run("docker", ["image", "inspect", image]); }
      catch (error) { if (signal.aborted) throw error; await run("docker", ["pull", image], { log: log("postgres-pull") }); }
      // Создание короткое и не прерывается посередине: после отмены клиентского
      // запроса Docker иначе может создать контейнер уже ПОСЛЕ cleanup.
      await run("docker", ["create", "--pull=never", "--name", container, "--label", `template-e2e=${container}`, "--publish", "127.0.0.1::5432", "--tmpfs", "/var/lib/postgresql/data", "-e", "POSTGRES_DB=gotemplate", "-e", "POSTGRES_USER=postgres", "-e", `POSTGRES_PASSWORD=${password}`, image], { signal: undefined, timeout: 60_000, log: log("postgres-create") });
      await run("docker", ["start", container]);
      for (let i = 0; i < 60; i++) {
        try { await run("docker", ["exec", container, "pg_isready", "-U", "postgres", "-d", "gotemplate"], { timeout: 5000 }); return { container }; }
        catch (error) { if (signal.aborted || i === 59) throw error; await delay(500); }
      }
    });
    const built = await stage(steps["backend-build"], async () => {
      await go("gotemplate", ["build", "-o", "bin/app.exe", "./cmd/app"], "backend-build");
      await go("gotemplate", ["build", "-o", "bin/bootstrap.exe", "./cmd/bootstrap"], "bootstrap-build");
    }, pg);
    let url: string;
    const migrated = await stage(steps.migrations, async () => {
      const [info]: { NetworkSettings: { Ports: Record<string, { HostPort: string }[]> } }[] =
        JSON.parse(await run("docker", ["inspect", container]));
      const port = await freePort();
      const hostPort = info?.NetworkSettings.Ports["5432/tcp"]?.[0]?.HostPort;
      assert.ok(hostPort, "Docker не назначил порт PostgreSQL");
      const env: NodeJS.ProcessEnv = {
        DB_HOST: "127.0.0.1", DB_PORT: hostPort,
        DB_NAME: undefined, DB_USER: undefined, DB_PASSWORD: password, DB_SSL_MODE: "disable",
        SERVER_HOST: "127.0.0.1", SERVER_PORT: String(port), LOG_FORMAT: "json",
        GOWORK: "off", GOTOOLCHAIN: "local", GOFLAGS: "-mod=readonly",
      };
      url = `http://127.0.0.1:${port}`;
      const cwd = join(dir, "backend/gotemplate");
      cpSync(join(cwd, ".env.example"), join(cwd, ".env"), { force: false, errorOnExist: true });
      const app = join(cwd, "bin/app.exe");
      proc = launch("go", ["run", "./cmd/app"], { cwd, env, log: log("backend") });
      await ready(`${url}/health`, proc, signal);
      const migration = await run("docker", ["exec", container, "psql", "-U", "postgres", "-d", "gotemplate", "-Atc", "SELECT version, dirty FROM schema_migrations"]);
      assert.match(migration, /^\d+\|f$/);
      for (let i = 0; i < 2; i++) await run(join(cwd, "bin/bootstrap.exe"), [], { cwd, env, log: log("bootstrap") });
      const seedCount = await run("docker", ["exec", container, "psql", "-U", "postgres", "-d", "gotemplate", "-Atc", "SELECT count(*) FROM example WHERE name = 'Root example'"]);
      assert.equal(seedCount, "1", "повторный bootstrap создал дубликаты");
      // Повторный запуск доказывает идемпотентность миграций, а не только health.
      await stop(proc);
      proc = launch(app, [], { cwd, env, log: log("backend") });
      await ready(`${url}/health`, proc, signal);
      return { migration, port };
    }, built);
    await stage(steps.api, () => apiSmoke(url), migrated);
  } finally {
    // Идентификатор известен до старта: даже ошибка start оставляет удаляемый ресурс.
    try { await stop(proc); }
    finally {
      try {
        // create мог завершиться в Docker уже после отмены клиентского процесса.
        const owned = await command("docker", ["ps", "-aq", "--filter", `label=template-e2e=${container}`], { timeout: 30_000 });
        for (const id of owned.split(/\s+/).filter(Boolean)) await command("docker", ["rm", "-f", "-v", id], { timeout: 30_000 });
        assert.equal(await command("docker", ["ps", "-aq", "--filter", `label=template-e2e=${container}`], { timeout: 30_000 }), "");
      } catch (error) { steps.cleanup.status = "failed"; steps.cleanup.error = error instanceof Error ? error.stack : String(error); save(); throw error; }
    }
  }
}

async function apiSmoke(url: string) {
  const headers = { "Content-Type": "application/json", "X-User-ID": randomUUID() };
  const request = async <Data = unknown,>(path: string, method = "GET", body?: { name: string }, status = 200, authenticated = true) => {
    const response = await fetch(`${url}/api/v1/example${path}`, {
      method, headers: authenticated ? headers : {}, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    });
    assert.equal(response.status, status, `${method} ${path}: ${response.status}`);
    if (status === 204) return;
    const payload: { error: boolean; data: Data } = await response.json();
    assert.equal(payload.error, status >= 400);
    return payload.data;
  };
  await request("", "GET", undefined, 401, false);
  await request("", "POST", { name: "" }, 400);
  const created = await request<{ id: string }>("", "POST", { name: "E2E example" }, 201);
  assert.ok(created?.id);
  assert.equal((await request<{ name: string }>(`/${created.id}`))?.name, "E2E example");
  assert.equal((await request<{ name: string }>(`/${created.id}`, "PATCH", { name: "Renamed example" }))?.name, "Renamed example");
  const found = await request<{ total: number; items: { id: string }[] }>("?q=Renamed&size=20&from=0");
  assert.equal(found?.total, 1);
  assert.equal(found?.items[0]?.id, created.id);
  await request(`/${created.id}`, "DELETE", undefined, 204);
  await request(`/${created.id}`, "GET", undefined, 404);
  return { flow: "401 → validation → create → read → patch → search → delete → 404" };
}
