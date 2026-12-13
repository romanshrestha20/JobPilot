import type { AuditRepository } from "@/lib/audit";
import { type Logger, log as defaultLogger } from "@/lib/log";
import type { StorageProvider } from "@/lib/storage/types";
import { CV_MAX_ATTEMPTS } from "../domain/document-state";
import type { CvDocumentRepository } from "../repository";
import type { CvQueue } from "./cv-queue";

export type CvRecoveryDeps = {
  repository: CvDocumentRepository;
  queue: CvQueue;
  storage: StorageProvider;
  audit: Pick<AuditRepository, "record">;
  /** A scanning or extracting claim older than this is stale. */
  staleAfterMs: number;
  maxAttempts?: number;
  now?: () => Date;
  logger?: Logger;
};

export type CvRecoveryResult = { reenqueued: number; ended: number; purged: number };

const PENDING_GRACE_MS = 2 * 60_000;
/** A pending document whose job was never delivered for this long is given up. */
const ABANDONED_MS = 60 * 60_000;
const SWEEP_LIMIT = 50;

/**
 * Run by the worker's recovery timer: sends stuck documents to the queue again (or ends them when
 * their attempts are used up), and applies retention (ADR 0017, decision 15): once `purge_after`
 * has passed, the stored file is deleted, then the row with its text and suggestions. A file that
 * cannot be deleted keeps its row, and the next sweep tries again.
 */
export function createCvRecovery(deps: CvRecoveryDeps) {
  const { repository, queue, storage, audit } = deps;
  const maxAttempts = deps.maxAttempts ?? CV_MAX_ATTEMPTS;
  const now = deps.now ?? (() => new Date());
  const logger = deps.logger ?? defaultLogger;

  return {
    async recover(): Promise<CvRecoveryResult> {
      const at = now().getTime();
      const result: CvRecoveryResult = { reenqueued: 0, ended: 0, purged: 0 };

      const stale = await repository.listStale({
        pendingBefore: new Date(at - PENDING_GRACE_MS),
        activeBefore: new Date(at - deps.staleAfterMs),
        limit: SWEEP_LIMIT,
      });
      for (const doc of stale) {
        const ids = { userId: doc.userId, cvId: doc.id, attempt: doc.attempts };
        const exhausted = doc.status !== "pending" && doc.attempts >= maxAttempts;
        const abandoned = doc.status === "pending" && doc.updatedAt.getTime() < at - ABANDONED_MS;
        if (exhausted || abandoned) {
          const code = exhausted ? "retries_exhausted" : "enqueue_failed";
          // The file goes now; if that fails, `end` keeps the key and makes the row due for purge.
          let fileDeleted = doc.storageKey === null;
          if (doc.storageKey !== null) {
            try {
              await storage.delete(doc.storageKey);
              fileDeleted = true;
            } catch {
              fileDeleted = false;
            }
          }
          const row = await repository.end(doc.userId, doc.id, code, { fileDeleted });
          if (row) {
            result.ended += 1;
            logger.warn({ event: "cv.recovery_ended", code, ...ids });
          }
          continue;
        }
        try {
          await queue.enqueue({ documentId: doc.id, userId: doc.userId });
          result.reenqueued += 1;
        } catch {
          logger.warn({ event: "cv.recovery_enqueue_failed", code: "enqueue_failed", ...ids });
        }
      }

      for (const doc of await repository.listDueForPurge(now(), SWEEP_LIMIT)) {
        if (doc.storageKey !== null) {
          try {
            await storage.delete(doc.storageKey);
          } catch {
            logger.warn({ event: "cv.purge_deferred", code: "storage_unavailable", cvId: doc.id });
            continue;
          }
        }
        if (await repository.delete(doc.userId, doc.id)) {
          await audit.record(doc.userId, "cv.purged", { subjectId: doc.id });
          result.purged += 1;
          logger.info({ event: "cv.purged", userId: doc.userId, cvId: doc.id });
        }
      }
      return result;
    },
  };
}
