import { type Logger, log as defaultLogger } from "@/lib/log";
import { ONBOARDING_MAX_ATTEMPTS } from "./queue";
import type { createOnboardingRepository } from "./repository";

export type OnboardingRecoveryDeps = {
  repository: ReturnType<typeof createOnboardingRepository>;
  queue: { enqueue(payload: { turnId: string; sessionId: string; userId: string }): Promise<void> };
  staleAfterMs: number;
  now?: () => Date;
  logger?: Logger;
};

export function createOnboardingRecovery(deps: OnboardingRecoveryDeps) {
  const now = deps.now ?? (() => new Date());
  const logger = deps.logger ?? defaultLogger;
  return {
    async recover() {
      const recovered = await deps.repository.recoverStaleTurns(
        new Date(now().getTime() - deps.staleAfterMs),
        ONBOARDING_MAX_ATTEMPTS,
      );
      let reenqueued = 0;
      for (const payload of recovered.requeue) {
        try {
          await deps.queue.enqueue(payload);
          reenqueued += 1;
        } catch {
          logger.warn({ event: "onboarding.recovery_enqueue_failed", code: "enqueue_failed" });
        }
      }
      if (recovered.failed > 0) {
        logger.warn({ event: "onboarding.recovered_failed", code: "retries_exhausted" });
      }
      return { reenqueued, failed: recovered.failed };
    },
  };
}
