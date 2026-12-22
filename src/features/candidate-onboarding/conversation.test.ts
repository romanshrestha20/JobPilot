import { describe, expect, it } from "vitest";
import {
  canPersistTurn,
  deletionRequestSchema,
  isDeletionTerminal,
  onboardingUserMessageSchema,
} from "./conversation";
import { DEFAULT_ONBOARDING_LIMITS } from "./limits";

describe("conversation retention and deletion contracts", () => {
  it("allows turns only while a session is active", () => {
    expect(canPersistTurn("active")).toBe(true);
    expect(canPersistTurn("deleting")).toBe(false);
    expect(canPersistTurn("deleted")).toBe(false);
  });

  it("treats deleted sessions as terminal and validates idempotency keys", () => {
    expect(isDeletionTerminal("deleted")).toBe(true);
    expect(isDeletionTerminal("deleting")).toBe(false);
    expect(() =>
      deletionRequestSchema.parse({
        sessionId: "00000000-0000-4000-8000-000000000001",
        idempotencyKey: "short",
      }),
    ).toThrow();
  });

  it("rejects blank and oversized user messages at the persistence boundary", () => {
    expect(onboardingUserMessageSchema.safeParse("   ").success).toBe(false);
    expect(
      onboardingUserMessageSchema.safeParse(
        "x".repeat(DEFAULT_ONBOARDING_LIMITS.maxUserMessageCharacters + 1),
      ).success,
    ).toBe(false);
    expect(onboardingUserMessageSchema.safeParse("A concise answer").success).toBe(true);
  });
});
