import { describe, expect, it } from "vitest";
import { onboardingResponseSchema } from "./conversation-contracts";
import { SYNTHETIC_MESSAGE_ID } from "./fixtures.testkit";

const evidence = { messageId: SYNTHETIC_MESSAGE_ID, quote: "TypeScript" };

describe("strict onboarding AI response contracts", () => {
  it("accepts a typed review response", () => {
    expect(
      onboardingResponseSchema.parse({
        kind: "review",
        facts: [
          {
            kind: "skill",
            value: { name: "TypeScript", level: "intermediate" },
            evidence,
          },
        ],
        suggestions: [
          {
            target: "skill",
            operation: "add",
            value: { name: "TypeScript", level: "intermediate" },
            evidenceFactIndexes: [0],
          },
        ],
        clarificationQuestions: [],
        nextAction: "review",
      }),
    ).toMatchObject({ kind: "review" });
  });

  it("rejects unknown response kinds and extra fields", () => {
    expect(() =>
      onboardingResponseSchema.parse({
        kind: "unknown",
        facts: [],
        suggestions: [],
        clarificationQuestions: [],
        nextAction: "review",
      }),
    ).toThrow();
    expect(() =>
      onboardingResponseSchema.parse({
        kind: "completion",
        facts: [],
        suggestions: [],
        clarificationQuestions: [],
        nextAction: "complete",
        unsupportedClaim: "I managed a team",
      }),
    ).toThrow();
  });

  it("requires a question for clarification responses", () => {
    expect(() =>
      onboardingResponseSchema.parse({
        kind: "clarification",
        facts: [],
        suggestions: [],
        clarificationQuestions: [],
        nextAction: "ask",
      }),
    ).toThrow();
  });
});
