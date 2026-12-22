import { describe, expect, it } from "vitest";
import {
  canRetryOnboardingFailure,
  onboardingTurnPayloadSchema,
  recoveryCode,
} from "./queue-contract";

describe("onboarding queue contracts", () => {
  it("accepts ids-only payloads and rejects candidate content", () => {
    expect(
      onboardingTurnPayloadSchema.parse({
        turnId: "00000000-0000-4000-8000-000000000001",
        sessionId: "00000000-0000-4000-8000-000000000002",
        userId: "user-1",
      }),
    ).toBeTruthy();
    expect(() =>
      onboardingTurnPayloadSchema.parse({
        turnId: "00000000-0000-4000-8000-000000000001",
        sessionId: "00000000-0000-4000-8000-000000000002",
        userId: "user-1",
        message: "private candidate data",
      }),
    ).toThrow();
  });

  it("allows two transient retries and then records exhaustion", () => {
    expect(canRetryOnboardingFailure("timeout", 0)).toBe(true);
    expect(canRetryOnboardingFailure("timeout", 1)).toBe(true);
    expect(canRetryOnboardingFailure("timeout", 2)).toBe(false);
    expect(recoveryCode("timeout", 2)).toBe("retries_exhausted");
    expect(recoveryCode("deleted", 0)).toBe("retries_exhausted");
  });
});
