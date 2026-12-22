import { z } from "zod";

export const DEFAULT_ONBOARDING_LIMITS = {
  maxActiveSessionsPerUser: 1,
  maxStoredConversationsPerUser: 50,
  maxMessagesPerConversation: 200,
  maxUserMessageCharacters: 8_000,
  maxContextMessages: 20,
  maxAiTurnsPerDay: 100,
  maxConcurrentTurnsPerSession: 1,
  providerTimeoutMs: 30_000,
  maxRetries: 2,
  backupRetentionDays: 30,
} as const;

const boundedInteger = (min: number, max: number) => z.number().int().min(min).max(max);

export const onboardingLimitsSchema = z.strictObject({
  maxActiveSessionsPerUser: z.literal(1),
  maxStoredConversationsPerUser: boundedInteger(1, 50),
  maxMessagesPerConversation: boundedInteger(1, 200),
  maxUserMessageCharacters: boundedInteger(1, 8_000),
  maxContextMessages: boundedInteger(1, 20),
  maxAiTurnsPerDay: boundedInteger(1, 100),
  maxConcurrentTurnsPerSession: z.literal(1),
  providerTimeoutMs: boundedInteger(1_000, 30_000),
  maxRetries: boundedInteger(0, 2),
  backupRetentionDays: boundedInteger(1, 30),
});

export type OnboardingLimits = z.infer<typeof onboardingLimitsSchema>;

export function parseOnboardingLimits(
  input: unknown = DEFAULT_ONBOARDING_LIMITS,
): OnboardingLimits {
  return onboardingLimitsSchema.parse(input);
}

export function mergeOnboardingLimits(overrides: Partial<OnboardingLimits>): OnboardingLimits {
  return parseOnboardingLimits({ ...DEFAULT_ONBOARDING_LIMITS, ...overrides });
}
