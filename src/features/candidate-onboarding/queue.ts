import { onboardingTurnPayloadSchema, type OnboardingTurnPayload } from "./queue-contract";
import { DEFAULT_ONBOARDING_LIMITS } from "./limits";

type QueueSender = {
  send(name: string, payload: object, options: { singletonKey: string }): Promise<void>;
};

export const ONBOARDING_QUEUE_NAME = "candidate-onboarding.turn";
export const ONBOARDING_RETRY_LIMIT = 2;
export const ONBOARDING_RETRY_DELAY_SECONDS = 30;
export const ONBOARDING_RETRY_DELAY_MAX_SECONDS = 300;
export const ONBOARDING_EXPIRE_SECONDS = 90;
export const ONBOARDING_MAX_ATTEMPTS = DEFAULT_ONBOARDING_LIMITS.maxRetries + 1;

export function createOnboardingQueue(sender: QueueSender) {
  return {
    async enqueue(payload: OnboardingTurnPayload) {
      const parsed = onboardingTurnPayloadSchema.parse(payload);
      await sender.send(ONBOARDING_QUEUE_NAME, parsed, { singletonKey: parsed.turnId });
    },
    parse(payload: unknown) {
      return onboardingTurnPayloadSchema.parse(payload);
    },
  };
}
