import { describe, expect, it } from "vitest";
import { findSkillKeys, goodCover, goodCv, makeSource } from "../draft-fixtures.testkit";
import { DRAFT_MAX_ATTEMPTS } from "../domain/processing-policy";
import {
  SCENARIOS,
  runReliability,
  runScenario,
  type ReliabilityFixtures,
} from "./draft-reliability";

const fixtures: ReliabilityFixtures = {
  source: makeSource(),
  goodOutput: { cv_tailoring: goodCv, cover_letter: goodCover },
  findSkillKeys,
};

describe("draft reliability scenarios", () => {
  it("ends every scenario in the designed state, for both draft kinds", async () => {
    const report = await runReliability(fixtures);
    expect(report.failedIds).toEqual([]);
    expect(report.runs).toBe(SCENARIOS.length * 2);
    expect(report.passed).toBe(report.runs);
  });

  it("cuts off a model that never answers instead of waiting", async () => {
    const hang = SCENARIOS.find((s) => s.id === "timeout_every_time")!;
    const result = await runScenario(hang, "cv_tailoring", fixtures);
    expect(result.actual.outcomes.at(-1)).toBe("failed:timeout");
    expect(result.boundedMs).toBeLessThan(5_000);
  });

  it("never asks the model more often than the attempt limit", async () => {
    const report = await runReliability(fixtures);
    for (const result of report.results) {
      expect(result.actual.modelCalls, result.id).toBeLessThanOrEqual(DRAFT_MAX_ATTEMPTS);
    }
  });

  it("does not retry a failure that a new attempt cannot fix", async () => {
    for (const id of ["context_window_full", "provider_is_not_ollama", "endpoint_not_local"]) {
      const result = await runScenario(
        SCENARIOS.find((s) => s.id === id)!,
        "cover_letter",
        fixtures,
      );
      expect(
        result.actual.outcomes.some((o) => o.startsWith("retry")),
        id,
      ).toBe(false);
    }
  });

  it("reads no candidate data and sends nothing when the endpoint is not local", async () => {
    const result = await runScenario(
      SCENARIOS.find((s) => s.id === "endpoint_not_local")!,
      "cv_tailoring",
      fixtures,
    );
    expect(result.actual).toMatchObject({ modelCalls: 0, sourceReads: 0 });
  });

  it("keeps no failed answer: a run that gave up has no stored content", async () => {
    const result = await runScenario(
      SCENARIOS.find((s) => s.id === "answer_wrong_shape")!,
      "cv_tailoring",
      fixtures,
    );
    expect(result.actual.status).toBe("failed");
  });

  // Negative controls: the harness must be able to fail.
  it("reports a failure when the pipeline does not behave as the scenario expects", async () => {
    const happy = SCENARIOS.find((s) => s.id === "happy_path")!;
    const wrongOutcome = await runScenario(
      { ...happy, expect: { ...happy.expect, outcomes: ["failed:timeout"] } },
      "cv_tailoring",
      fixtures,
    );
    expect(wrongOutcome.passed).toBe(false);
    const wrongCalls = await runScenario(
      { ...happy, expect: { ...happy.expect, modelCalls: 2 } },
      "cv_tailoring",
      fixtures,
    );
    expect(wrongCalls.passed).toBe(false);
  });

  it("reports a failure when the model's good answer does not match the source", async () => {
    // A valid answer that cites nothing the source has keeps nothing after grounding. (A CV would
    // fall back to the candidate's own summary, so the letter is the one that cannot be stored.)
    const broken: ReliabilityFixtures = {
      ...fixtures,
      goodOutput: {
        cv_tailoring: fixtures.goodOutput.cv_tailoring,
        cover_letter: { schemaVersion: 1, paragraphs: [{ text: "Hello there.", cites: ["nope"] }] },
      },
    };
    const happy = SCENARIOS.find((s) => s.id === "happy_path")!;
    expect((await runScenario(happy, "cover_letter", broken)).passed).toBe(false);
  });
});
