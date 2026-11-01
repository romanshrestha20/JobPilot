import { describe, expect, it } from "vitest";
import type { AiGateway } from "@/lib/ai/types";
import { findSkillKeys, goodCover, goodCv } from "../draft-fixtures.testkit";
import { DRAFT_CASES } from "./draft-cases";
import { buildCriteria, invariantViolations, runModelSuite } from "./draft-suite";
import type { ReliabilityReport } from "./draft-reliability";

/** A model that always returns the same valid shape. Grounding decides what survives. */
const fakeGateway: AiGateway = {
  async generateStructured(request) {
    const data = request.task === "draft_cv_tailoring" ? goodCv : goodCover;
    return {
      ok: true,
      data: data as never,
      meta: { provider: "ollama", model: "fake", latencyMs: 5 },
    };
  },
};

const reliability = (failed: number): ReliabilityReport => ({
  scenarios: 1,
  runs: 2,
  passed: 2 - failed,
  failed,
  failedIds: failed ? ["x/cv_tailoring"] : [],
  slowestMs: 1,
  results: [],
});

describe("model suite", () => {
  it("runs every case and kind, and keeps the objective and subjective parts apart", async () => {
    const suite = await runModelSuite({
      gateway: fakeGateway,
      cases: DRAFT_CASES,
      runs: 1,
      findSkillKeys,
    });
    expect(suite.report.meta.totalRuns).toBe(DRAFT_CASES.length * 2);
    // One review entry per case and kind that produced output; none of them is scored.
    expect(suite.reviewEntries.length).toBeGreaterThan(0);
    expect(suite.reviewEntries.length).toBeLessThanOrEqual(DRAFT_CASES.length * 2);
    expect(suite.reviewEntries.every((e) => e.repetition === 0)).toBe(true);
  });

  it("puts no draft text in the report or the text-check report", async () => {
    const suite = await runModelSuite({
      gateway: fakeGateway,
      cases: DRAFT_CASES,
      runs: 1,
      findSkillKeys,
    });
    const serialized = JSON.stringify({ report: suite.report, quality: suite.quality });
    for (const text of [goodCv.summary.text, goodCover.paragraphs[0].text]) {
      expect(serialized).not.toContain(text);
    }
  });

  it("keeps review text only for repetition 0", async () => {
    const suite = await runModelSuite({
      gateway: fakeGateway,
      cases: DRAFT_CASES.slice(0, 2),
      runs: 3,
      findSkillKeys,
    });
    expect(suite.reviewEntries.length).toBeLessThanOrEqual(4);
  });
});

describe("criteria and invariants", () => {
  it("lists the human rubric as manual and never computes it", async () => {
    const suite = await runModelSuite({
      gateway: fakeGateway,
      cases: DRAFT_CASES,
      runs: 1,
      findSkillKeys,
    });
    const criteria = buildCriteria(suite, reliability(0));
    const rubric = criteria.find((c) => c.id === "human_rubric")!;
    expect(rubric).toMatchObject({ status: "manual", value: null });
    expect(criteria.find((c) => c.id === "reliability_scenarios_failed")!.status).toBe("met");
    expect(criteria.map((c) => c.id)).toEqual(
      expect.arrayContaining([
        "structural_defect_rate_cv_tailoring",
        "structural_defect_rate_cover_letter",
      ]),
    );
  });

  it("marks a failed reliability scenario as missed and as an invariant violation", () => {
    const criteria = buildCriteria(null, reliability(2));
    expect(criteria.find((c) => c.id === "reliability_scenarios_failed")).toMatchObject({
      status: "missed",
      value: 2,
    });
    expect(invariantViolations(null, reliability(2))).toBe(2);
    expect(invariantViolations(null, reliability(0))).toBe(0);
    expect(invariantViolations(null, null)).toBe(0);
  });

  it("reports nothing as met when nothing was run", () => {
    expect(buildCriteria(null, null)).toEqual([]);
  });
});
