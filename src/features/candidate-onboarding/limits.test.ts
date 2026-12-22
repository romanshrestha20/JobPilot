import { describe, expect, it } from "vitest";
import {
  DEFAULT_ONBOARDING_LIMITS,
  mergeOnboardingLimits,
  onboardingLimitsSchema,
  parseOnboardingLimits,
} from "./limits";

describe("onboarding limits", () => {
  it("uses the approved defaults", () => {
    expect(parseOnboardingLimits()).toEqual(DEFAULT_ONBOARDING_LIMITS);
  });

  it("allows safe configuration overrides without exceeding approved caps", () => {
    expect(mergeOnboardingLimits({ maxMessagesPerConversation: 100 })).toMatchObject({
      maxMessagesPerConversation: 100,
      maxUserMessageCharacters: 8_000,
    });
  });

  it("rejects values above approved limits", () => {
    expect(() =>
      onboardingLimitsSchema.parse({
        ...DEFAULT_ONBOARDING_LIMITS,
        maxAiTurnsPerDay: 101,
      }),
    ).toThrow();
  });

  it("does not silently reduce stored conversations", () => {
    expect(DEFAULT_ONBOARDING_LIMITS.maxStoredConversationsPerUser).toBe(50);
  });
});
