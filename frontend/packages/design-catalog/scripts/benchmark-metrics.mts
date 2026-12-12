import { z } from "zod";

export async function elapsed(run: () => Promise<unknown>) {
  const start = performance.now();
  await run();
  return Math.round(performance.now() - start);
}

export function distribution(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length || !sorted.every(Number.isFinite)) {
    throw new Error("Нет корректной выборки для замера");
  }
  const n = sorted.length;
  const min = sorted[0]!;
  const max = sorted[n - 1]!;
  const median =
    (sorted[Math.floor((n - 1) / 2)]! + sorted[Math.floor(n / 2)]!) / 2;
  // При меньшем числе прогонов p95 совпал бы с худшим результатом.
  const p95 = n >= 20 ? sorted[Math.ceil(n * 0.95) - 1]! : undefined;
  return { n, min, median, p95, max, spread: max - min };
}

export type Metrics = Record<string, ReturnType<typeof distribution>>;

export function summarize(group: string, runs: Record<string, number>[]) {
  const metrics: Metrics = {};
  for (const key of Object.keys(runs[0] ?? {})) {
    metrics[group + "." + key] = distribution(runs.map((run) => run[key]!));
  }
  return metrics;
}

const limit = z.number().finite().nonnegative();
const limits = z.record(
  z.string(),
  z
    .object({
      median: limit.optional(),
      p95: limit.optional(),
      max: limit.optional(),
    })
    .strict()
    .refine((value) => Object.keys(value).length > 0),
);

export function checkBudgets(measurements: Metrics, input: unknown) {
  const errors = [];
  for (const [name, budget] of Object.entries(limits.parse(input))) {
    for (const property of ["median", "p95", "max"] as const) {
      const expected = budget[property];
      if (expected === undefined) {
        continue;
      }
      const actual = measurements[name]?.[property];
      if (actual === undefined) {
        errors.push(
          `Нет замера ${name}.${property} с нужным количеством повторов`,
        );
      } else if (actual > expected) {
        errors.push(`${name}.${property} = ${actual} > ${expected}`);
      }
    }
  }
  if (errors.length) {
    throw new Error(errors.join("\n"));
  }
}
