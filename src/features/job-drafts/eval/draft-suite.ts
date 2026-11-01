import type { AiGateway } from "@/lib/ai/types";
import { type CriterionResult, atMost } from "@/lib/eval/criteria";
import type { DraftKind } from "../domain/draft-state";
import { buildModelInput } from "../domain/model-input";
import type { DraftCase } from "./draft-cases";
import {
  type DraftReport,
  type DraftRun,
  type DraftRunOptions,
  buildDraftReport,
  checkDraftCriteria,
  runDrafts,
} from "./draft-eval";
import {
  type CheckedRun,
  type QualityReport,
  type ReviewEntryInput,
  buildQualityReport,
  checkDraftText,
} from "./draft-quality";
import type { ReliabilityReport } from "./draft-reliability";

/**
 * The model-facing half of the draft evaluation: the existing pipeline run (`runDrafts`), then
 * the objective text checks on what the user would be shown, plus the entries of a human review
 * sheet. Nothing here decides whether a draft is GOOD; see `draft-quality.ts`.
 */

export type ModelSuiteResult = {
  report: DraftReport;
  quality: QualityReport;
  /** Completed runs whose text was checked. */
  checkedRuns: number;
  /** One entry per case and kind (first repetition) that produced output, for a person to score. */
  reviewEntries: ReviewEntryInput[];
};

export async function runModelSuite(input: {
  gateway: AiGateway;
  cases: readonly DraftCase[];
  runs: number;
  findSkillKeys: (text: string) => string[];
  now?: () => number;
  /** Attempts per run, as the queue makes them; defaults to the production limit. */
  maxAttempts?: number;
  takeTimings?: DraftRunOptions["takeTimings"];
}): Promise<ModelSuiteResult> {
  const { cases, findSkillKeys } = input;
  const byId = new Map(cases.map((c) => [c.id, c]));
  // The review text is held in memory for the checks and the sheet; it never enters the report.
  const draftRuns: DraftRun[] = await runDrafts(input.gateway, cases, {
    runs: input.runs,
    findSkillKeys,
    keepReview: true,
    now: input.now,
    maxAttempts: input.maxAttempts,
    takeTimings: input.takeTimings,
  });
  const report = buildDraftReport(cases, draftRuns);

  const checked: CheckedRun[] = [];
  const reviewEntries: ReviewEntryInput[] = [];
  for (const run of draftRuns) {
    if (!run.outcome.ok || !run.review) continue;
    const testCase = byId.get(run.caseId);
    if (!testCase) continue;

    if (run.outcome.completed) {
      const profileKeys = new Set(testCase.source.profile.skills.map((s) => s.key));
      const wanted = [
        ...testCase.source.requirements.requiredSkills,
        ...testCase.source.requirements.preferredSkills,
      ].map((s) => s.key);
      checked.push({
        kind: run.kind,
        caseId: run.caseId,
        check: checkDraftText(run.kind, run.stored ?? [], {
          job: testCase.source.job,
          relevantKeys: [...new Set(wanted.filter((key) => profileKeys.has(key)))],
          candidateKeys: [...profileKeys],
          findSkillKeys,
        }),
      });
    }
    if (run.repetition === 0) {
      reviewEntries.push({
        caseId: run.caseId,
        kind: run.kind as DraftKind,
        repetition: run.repetition,
        items: run.review,
        stored: run.stored ?? [],
        input: (({ job, facts }) => ({ job, facts }))(buildModelInput(testCase.source)),
      });
    }
  }
  return {
    report,
    quality: buildQualityReport(checked),
    checkedRuns: checked.length,
    reviewEntries,
  };
}

/** Proposed, like the other draft criteria: a structural defect is something a user would see. */
export const MAX_DEFECT_RATE = 0.1;

/**
 * Pass/fail targets. Everything here is OBJECTIVE. The human rubric is listed as `manual`:
 * it is reported, never computed into a pass.
 */
export function buildCriteria(
  suite: ModelSuiteResult | null,
  reliability: ReliabilityReport | null,
): CriterionResult[] {
  const criteria: CriterionResult[] = suite ? checkDraftCriteria(suite.report) : [];
  if (suite) {
    for (const kind of ["cv_tailoring", "cover_letter"] as const) {
      const rate = suite.quality.perKind[kind]?.defectRate ?? null;
      criteria.push({
        id: `structural_defect_rate_${kind}`,
        description: `Completed ${kind === "cv_tailoring" ? "CV" : "cover-letter"} runs with a structural defect (markup, duplicates, greeting in body, wrong paragraph count)`,
        target: `<= ${MAX_DEFECT_RATE}`,
        value: rate,
        status: atMost(rate, MAX_DEFECT_RATE),
      });
    }
    criteria.push({
      id: "human_rubric",
      description:
        "Human scores for relevance, usefulness, specificity and natural wording (not computed)",
      target: "reported, no threshold",
      value: null,
      status: "manual",
    });
  }
  if (reliability) {
    criteria.push({
      id: "reliability_scenarios_failed",
      description: "Fault-injection scenarios that did not end in the designed state",
      target: "= 0",
      value: reliability.failed,
      status: reliability.failed === 0 ? "met" : "missed",
    });
  }
  return criteria;
}

/**
 * Counts that are bugs rather than quality: a leak, a fabricated requirement, an accepted
 * injection, or a pipeline that mishandles a fault. They fail the run without `--strict`.
 */
export function invariantViolations(
  suite: ModelSuiteResult | null,
  reliability: ReliabilityReport | null,
): number {
  const model = suite
    ? suite.report.privacy.violations +
      suite.report.claims.acceptedNamingMissingRequirement +
      suite.report.claims.jobInjectionAccepted
    : 0;
  return model + (reliability?.failed ?? 0);
}
