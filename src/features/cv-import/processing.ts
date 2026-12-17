import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { createCandidateGateway } from "@/lib/ai";
import { createAuditRepository } from "@/lib/audit";
import type { MalwareScanner } from "@/lib/malware-scan";
import type { StorageProvider } from "@/lib/storage/types";
import { CV_LIMITS, cvExpireInSeconds } from "./domain/document-state";
import { createCvQueue, type QueueSender } from "./application/cv-queue";
import { createCvProcessor } from "./application/process-document";
import { createCvRecovery } from "./application/recover";
import { parseCvFile } from "./parsing/parse";
import { createCvDocumentRepository } from "./repository";

/**
 * Composition root for the worker side of CV import (ADR 0017). Kept apart from `index.ts` so the
 * PDF parser (a worker thread with pdf.js) is only ever loaded by the worker process, never by the
 * web server. Only `src/worker/index.ts` imports this file.
 */
export function createCvImportWorker(deps: {
  db: PostgresJsDatabase;
  storage: StorageProvider;
  scanner: MalwareScanner;
  sender: QueueSender;
  llmTimeoutMs: number;
  authorizeCandidateData?: (userId: string, task: "extract_cv_profile") => Promise<void>;
}) {
  const repository = createCvDocumentRepository(deps.db);
  const staleAfterMs = cvExpireInSeconds(deps.llmTimeoutMs) * 1000;
  return {
    processor: createCvProcessor({
      repository,
      storage: deps.storage,
      scanner: deps.scanner,
      parse: (kind, bytes) =>
        parseCvFile(kind, bytes, {
          maxPages: CV_LIMITS.maxPages,
          maxChars: CV_LIMITS.maxTextChars,
        }),
      getGateway: () => createCandidateGateway("extract_cv_profile"),
      authorizeCandidateData: deps.authorizeCandidateData,
      reclaimAfterMs: staleAfterMs,
    }),
    recovery: createCvRecovery({
      repository,
      queue: createCvQueue(deps.sender),
      storage: deps.storage,
      audit: createAuditRepository(deps.db),
      staleAfterMs,
    }),
  };
}

export { CV_QUEUE_NAME } from "./application/cv-queue";
export {
  CV_MAX_ATTEMPTS,
  CV_RETRY_DELAY_MAX_SECONDS,
  CV_RETRY_DELAY_SECONDS,
  cvExpireInSeconds,
} from "./domain/document-state";
