import {
  SYNTHETIC_PROVIDER_CASES,
  runSyntheticProviderEvaluation,
} from "@/lib/ai/provider-evaluation";

const providers = [
  { provider: "gemini" as const, model: "synthetic-gemini", latencyMs: 18 },
  { provider: "groq" as const, model: "synthetic-groq", latencyMs: 12 },
];

async function main() {
  const reports = await Promise.all(
    providers.map((config) =>
      runSyntheticProviderEvaluation({
        ...config,
        inputCostPerMillionTokens: 0,
        outputCostPerMillionTokens: 0,
        generate: async (testCase) => ({
          output: {
            requiredSkills: testCase.expectedRequired,
            preferredSkills: testCase.expectedPreferred,
          },
          latencyMs: config.latencyMs,
          inputTokens: 100,
          outputTokens: 20,
          ok: true,
        }),
      }),
    ),
  );

  console.log(
    JSON.stringify(
      {
        synthetic: true,
        measuresModelQuality: false,
        cases: SYNTHETIC_PROVIDER_CASES.map(({ id }) => id),
        reports,
        caveats: [
          "No Gemini or Groq network call was made.",
          "Latency, cost and output quality are deterministic adapter-pipeline baselines, not provider measurements.",
          "Run real-provider evaluation only after terms, credentials and budget are approved.",
        ],
      },
      null,
      2,
    ),
  );
}

void main();
