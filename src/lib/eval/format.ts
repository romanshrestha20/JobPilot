import type { CriterionResult } from "./criteria";
import type { MetricDelta } from "./stats";

const show = (value: number | null) =>
  value === null ? "n/a" : String(Math.round(value * 1e4) / 1e4);

/** One line per criterion: status, id, measured value, target. Numbers and ids only. */
export function formatCriteria(results: readonly CriterionResult[]): string[] {
  const label = {
    met: "MET   ",
    missed: "MISSED",
    not_evaluable: "N/A   ",
    manual: "MANUAL",
  } as const;
  return results.map(
    (r) => `${label[r.status]} ${r.id}: ${show(r.value)} (target ${r.target}) - ${r.description}`,
  );
}

/** The differences between two runs, as `path: a -> b (+delta)`. */
export function formatDeltas(deltas: readonly MetricDelta[]): string[] {
  if (deltas.length === 0) return ["No numeric differences."];
  return deltas.map(({ path, a, b, delta }) => {
    const change = delta === null ? "" : ` (${delta > 0 ? "+" : ""}${delta})`;
    return `${path}: ${show(a)} -> ${show(b)}${change}`;
  });
}
