import { describe, expect, it } from "vitest";
import {
  assertSuggestionTransition,
  canTransitionSuggestion,
  suggestionSchema,
} from "./suggestions";

const suggestion = {
  id: "00000000-0000-4000-8000-000000000010",
  userId: "user-1",
  sessionId: "00000000-0000-4000-8000-000000000011",
  target: "skill" as const,
  operation: "add" as const,
  value: { name: "TypeScript", level: "intermediate" as const },
  evidence: {
    messageId: "00000000-0000-4000-8000-000000000012",
    quote: "TypeScript",
  },
  identityKey: "skill:typescript",
  baseRevision: BigInt(0),
  status: "pending" as const,
};

describe("profile suggestion contracts", () => {
  it("validates a typed suggestion and rejects unknown fields", () => {
    expect(suggestionSchema.parse(suggestion)).toEqual(suggestion);
    expect(() => suggestionSchema.parse({ ...suggestion, unexpected: true })).toThrow();
  });

  it("allows review and application but not mutation after application", () => {
    expect(canTransitionSuggestion("pending", "accepted")).toBe(true);
    expect(canTransitionSuggestion("accepted", "applied")).toBe(true);
    expect(canTransitionSuggestion("applied", "pending")).toBe(false);
    expect(() => assertSuggestionTransition("applied", "pending")).toThrow(
      "invalid_profile_suggestion_transition",
    );
  });
});
