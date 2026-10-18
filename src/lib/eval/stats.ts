import { createHash } from "node:crypto";

/**
 * Small, exact helpers for evaluation reports. A value that cannot be computed is `null`, never
 * 0 or 1: an empty denominator must not read as a perfect or a failed result.
 */

/** Rounds to 4 decimals; non-finite values become null. Never returns -0. */
export function round4(value: number): number | null {
  if (!Number.isFinite(value)) return null;
  const rounded = Math.round(value * 10_000) / 10_000;
  return rounded === 0 ? 0 : rounded;
}

/** `numerator / denominator`, or null when there is nothing to divide by. */
export function rate(numerator: number, denominator: number): number | null {
  return denominator > 0 ? numerator / denominator : null;
}

export function mean(values: readonly number[]): number | null {
  return values.length === 0 ? null : values.reduce((sum, v) => sum + v, 0) / values.length;
}

/** Sample standard deviation (n - 1). Null for fewer than two values. */
export function stdev(values: readonly number[]): number | null {
  if (values.length < 2) return null;
  const m = mean(values)!;
  return Math.sqrt(values.reduce((sum, v) => sum + (v - m) ** 2, 0) / (values.length - 1));
}

/**
 * Nearest-rank percentile: the smallest value with at least p percent of the sample at or below
 * it. Null for an empty sample. `p` is 0 to 100.
 */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  if (p < 0 || p > 100) throw new RangeError("p must be between 0 and 100");
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1];
}

/** Smallest sample for which the 95th percentile is the 19th-of-20 or a real order statistic. */
export const MIN_SAMPLES_FOR_P95 = 20;

/** A percentile only when the sample is large enough for it to mean something, else null. */
export function percentileIfEnough(
  values: readonly number[],
  p: number,
  minSamples: number,
): number | null {
  return values.length >= minSamples ? percentile(values, p) : null;
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/**
 * JSON with sorted keys and numbers rounded to 4 decimals, so two reports built from the same
 * inputs are byte-identical and can be diffed. Throws on a value JSON cannot represent exactly.
 */
export function stableStringify(value: unknown): string {
  const normalize = (input: unknown): unknown => {
    if (input === null || typeof input === "string" || typeof input === "boolean") return input;
    if (typeof input === "number") return round4(input);
    if (Array.isArray(input)) return input.map(normalize);
    if (typeof input === "object") {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(input as object).sort()) {
        const child = (input as Record<string, unknown>)[key];
        if (child !== undefined) out[key] = normalize(child);
      }
      return out;
    }
    throw new TypeError(`Cannot serialize a ${typeof input} in a report`);
  };
  return `${JSON.stringify(normalize(value), null, 2)}\n`;
}

export type MetricDelta = {
  path: string;
  a: number | null;
  b: number | null;
  delta: number | null;
};

/** Every numeric leaf that differs between two reports, by dotted path. Strings are ignored. */
export function compareNumbers(a: unknown, b: unknown): MetricDelta[] {
  const leaves = (value: unknown, path: string, out: Map<string, number | null>) => {
    if (value === null && path !== "") out.set(path, null);
    else if (typeof value === "number") out.set(path, value);
    else if (Array.isArray(value)) value.forEach((item, i) => leaves(item, `${path}[${i}]`, out));
    else if (value && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        leaves(child, path === "" ? key : `${path}.${key}`, out);
      }
    }
  };
  const left = new Map<string, number | null>();
  const right = new Map<string, number | null>();
  leaves(a, "", left);
  leaves(b, "", right);
  const deltas: MetricDelta[] = [];
  for (const path of [...new Set([...left.keys(), ...right.keys()])].sort()) {
    const x = left.get(path) ?? null;
    const y = right.get(path) ?? null;
    if (x === y) continue;
    deltas.push({ path, a: x, b: y, delta: x !== null && y !== null ? round4(y - x) : null });
  }
  return deltas;
}
