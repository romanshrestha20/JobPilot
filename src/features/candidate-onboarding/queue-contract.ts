import { z } from "zod";
import { DEFAULT_ONBOARDING_LIMITS, type OnboardingLimits } from "./limits";

export const onboardingTurnPayloadSchema = z.strictObject({
  turnId: z.uuid(),
  sessionId: z.uuid(),
  userId: z.string().min(1),
});
export type OnboardingTurnPayload = z.infer<typeof onboardingTurnPayloadSchema>;

export const ONBOARDING_FAILURE_CODES = [
  "provider_unavailable",
  "model_unavailable",
  "timeout",
  "rate_limited",
  "invalid_output",
  "unsupported_content",
  "privacy_consent_required",
  "enqueue_failed",
  "retries_exhausted",
  "deleted",
] as const;
export type OnboardingFailureCode = (typeof ONBOARDING_FAILURE_CODES)[number];

export const RETRYABLE_ONBOARDING_FAILURES = [
  "provider_unavailable",
  "model_unavailable",
  "timeout",
  "rate_limited",
  "invalid_output",
] as const satisfies readonly OnboardingFailureCode[];

export function canRetryOnboardingFailure(
  code: OnboardingFailureCode,
  retryCount: number,
  limits: OnboardingLimits = DEFAULT_ONBOARDING_LIMITS,
): boolean {
  return (
    RETRYABLE_ONBOARDING_FAILURES.includes(
      code as (typeof RETRYABLE_ONBOARDING_FAILURES)[number],
    ) && retryCount < limits.maxRetries
  );
}

export function recoveryCode(
  code: OnboardingFailureCode,
  retryCount: number,
  limits: OnboardingLimits = DEFAULT_ONBOARDING_LIMITS,
): OnboardingFailureCode {
  return canRetryOnboardingFailure(code, retryCount, limits) ? code : "retries_exhausted";
}
