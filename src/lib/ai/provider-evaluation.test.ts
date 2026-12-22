import { describe, expect, it } from "vitest";
import { SYNTHETIC_PROVIDER_CASES, runSyntheticProviderEvaluation } from "./provider-evaluation";

describe("synthetic provider evaluation", () => {
  it("reports repeatable quality, latency, cost and reliability metrics", async () => {
    const report = await runSyntheticProviderEvaluation({
      provider: "gemini",
      model: "synthetic-gemini",
      inputCostPerMillionTokens: 1,
      outputCostPerMillionTokens: 2,
      generate: async (testCase) => ({
        output: {
          requiredSkills: testCase.expectedRequired,
          preferredSkills: testCase.expectedPreferred,
        },
        latencyMs: testCase.id === "frontend-and-testing" ? 20 : 10,
        inputTokens: 100,
        outputTokens: 20,
        ok: true,
      }),
    });
    expect(report).toMatchObject({
      cases: SYNTHETIC_PROVIDER_CASES.length,
      validRate: 1,
      precision: 1,
      recall: 1,
      reliability: { attempts: 3, successes: 3, failures: 0 },
    });
    expect(report.latencyMs).toEqual({ p50: 10, p95: 20, max: 20 });
    expect(report.estimatedCostUsd).toBe(0.00042);
  });

  it("counts malformed and failed provider responses without throwing", async () => {
    const report = await runSyntheticProviderEvaluation({
      provider: "groq",
      model: "synthetic-groq",
      generate: async () => ({
        output: { requiredSkills: ["invented"], preferredSkills: [] },
        latencyMs: 30,
        inputTokens: 0,
        outputTokens: 0,
        ok: false,
      }),
    });
    expect(report.validRate).toBe(1);
    expect(report.reliability).toEqual({ attempts: 3, successes: 0, failures: 3 });
    expect(report.precision).toBe(0);
  });
});
