import { type Logger, log as defaultLogger } from "@/lib/log";
import {
  ABANDONED_PENDING_SECONDS,
  DRAFT_MAX_ATTEMPTS,
  STALE_PENDING_SECONDS,
  STALE_SWEEP_LIMIT,
  staleProcessingSeconds,
} from "../domain/processing-policy";
import type { DraftRepository } from "../repository";
import type { DraftQueue } from "./ports";

export type RecoveryResult = { reenqueued: number; failed: number; skipped: number };

export type RecoveryDeps = {
  repository: DraftRepository;
  queue: DraftQueue;
  llmTimeoutMs: number;
  maxAttempts?: number;
  now?: () => Date;
  logger?: Logger;
};

/**
 * Finds runs that stopped changing and either sends them to the queue again or ends them (the
 * same policy as analysis recovery): a `pending` run is enqueued again, or failed once it is far
 * too old; a `processing` run with every attempt used is failed; one with attempts left whose
 * queue job is gone is enqueued again. Each decision is a conditional update or a deduplicated
 * send, so several workers may run it at once.
 */
export function createStaleRecovery(deps: RecoveryDeps) {
  const { repository, queue, llmTimeoutMs } = deps;
  const maxAttempts = deps.maxAttempts ?? DRAFT_MAX_ATTEMPTS;
  const now = deps.now ?? (() => new Date());
  const logger = deps.logger ?? defaultLogger;
  const ago = (from: Date, seconds: number) => new Date(from.getTime() - seconds * 1000);

  return {
    async recover(): Promise<RecoveryResult> {
      const at = now();
      const abandonedBefore = ago(at, ABANDONED_PENDING_SECONDS);
      const processingBefore = ago(at, staleProcessingSeconds(llmTimeoutMs));
      const stale = await repository.listStale({
        pendingBefore: ago(at, STALE_PENDING_SECONDS),
        processingBefore,
        limit: STALE_SWEEP_LIMIT,
      });

      const result: RecoveryResult = { reenqueued: 0, failed: 0, skipped: 0 };
      for (const run of stale) {
        const ids = { userId: run.userId, draftId: run.id, attempt: run.attempts };

        if (run.status === "processing" && run.attempts >= maxAttempts) {
          const row = await repository.failIfStale(
            run.userId,
            run.id,
            "retries_exhausted",
            processingBefore,
          );
          if (row) {
            result.failed += 1;
            logger.warn({ event: "draft.recovered_failed", code: "retries_exhausted", ...ids });
          } else {
            result.skipped += 1;
          }
          continue;
        }

        if (run.status === "pending") {
          const row = await repository.failIfStale(
            run.userId,
            run.id,
            "enqueue_failed",
            abandonedBefore,
          );
          if (row) {
            result.failed += 1;
            logger.warn({ event: "draft.recovered_failed", code: "enqueue_failed", ...ids });
            continue;
          }
        }

        try {
          await queue.enqueue({ draftId: run.id, userId: run.userId });
          result.reenqueued += 1;
          logger.info({ event: "draft.reenqueued", ...ids });
        } catch {
          result.skipped += 1;
          logger.error({ event: "draft.reenqueue_failed", code: "enqueue_failed", ...ids });
        }
      }
      return result;
    },
  };
}

export type StaleRecovery = ReturnType<typeof createStaleRecovery>;
