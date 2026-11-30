import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function goModules(root: string): string[] {
  const backend = join(root, "backend");
  const modules = readdirSync(backend, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && existsSync(join(backend, entry.name, "go.mod")))
    .map(entry => entry.name).sort();
  if (!modules.length) throw new Error("Не найдены модули backend/*/go.mod");
  return modules;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = process.cwd();
  const checks = process.argv.length === 2 ? ["build", "vet", "test", "lint"] : process.argv.slice(2);
  if (checks.some(check => !["build", "vet", "test", "lint"].includes(check))) {
    throw new Error("Запуск из корня: node scripts/check-go.mts [build|vet|test|lint]");
  }
  const lint = join(root, "scripts", existsSync(join(root, "scripts/lint-go.mts")) ? "lint-go.mts" : "lint-go.mjs");
  for (const module of goModules(root)) {
    for (const check of checks) {
      console.log(`[backend/${module}] ${check}`);
      const result = spawnSync(check === "lint" ? process.execPath : "go", check === "lint" ? [lint] : [check, "./..."], {
        cwd: join(root, "backend", module), stdio: "inherit",
        env: { ...process.env, GOWORK: "off", GOTOOLCHAIN: "local", GOFLAGS: "-mod=readonly" },
      });
      if (result.error) throw result.error;
      if (result.status !== 0) process.exit(result.status ?? 1);
    }
  }
}
