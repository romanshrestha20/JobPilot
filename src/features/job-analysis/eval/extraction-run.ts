import type { AiGateway } from "@/lib/ai/types";
import { extractRequirements } from "../application/extract";
import type { ExtractionCase } from "./extraction-fixtures";
import type { ExtractionRun } from "./extraction-metrics";

export type RunOptions = {
  /** Repetitions per case. Several runs show how stable a model is. */
  runs: number;
  /** Milliseconds clock; injectable so tests are deterministic. */
  now?: () => number;
};

/**
 * Runs each case `runs` times through the production extraction use case and records what came
 * back. Failures are recorded as failures; nothing is retried, repaired or skipped. Runs go one
 * after another, in case order, so a local model is never asked to do two at once.
 */
export async function runExtraction(
  gateway: AiGateway,
  cases: readonly ExtractionCase[],
  options: RunOptions,
): Promise<ExtractionRun[]> {
  if (!Number.isInteger(options.runs) || options.runs < 1 || options.runs > 20) {
    throw new RangeError("runs must be an integer from 1 to 20");
  }
  const now = options.now ?? (() => performance.now());
  const results: ExtractionRun[] = [];
  for (let repetition = 0; repetition < options.runs; repetition += 1) {
    for (const testCase of cases) {
      const started = now();
      const result = await extractRequirements(gateway, testCase.text);
      const latencyMs = Math.max(0, now() - started);
      results.push({
        caseId: testCase.id,
        repetition,
        latencyMs,
        outcome: result.ok
          ? {
              ok: true,
              required: result.requirements.requiredSkills.map(({ key, name, mapped }) => ({
                key,
                name,
                mapped,
              })),
              preferred: result.requirements.preferredSkills.map(({ key, name, mapped }) => ({
                key,
                name,
                mapped,
              })),
              minYears: result.requirements.minYearsExperience,
              workMode: result.requirements.workMode,
              languages: result.requirements.languages.map((entry) => entry.language),
              locations: result.requirements.locations,
              droppedUngrounded: result.requirements.droppedUngrounded,
              quotedKept:
                (result.requirements.education?.length ?? 0) +
                (result.requirements.experience?.length ?? 0) +
                (result.requirements.responsibilities?.length ?? 0),
            }
          : { ok: false, code: result.code },
      });
    }
  }
  return results;
}
