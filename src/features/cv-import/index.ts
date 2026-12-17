import "server-only";
import { createAuditRepository } from "@/lib/audit";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { log } from "@/lib/log";
import { createProducerQueue } from "@/lib/queue";
import { createConfiguredStorage } from "@/lib/storage";
import { resolveTaskRouting } from "@/lib/ai/task-routing";
import { snapshotForTask } from "@/lib/ai/provider-snapshot";
import { createCvQueue } from "./application/cv-queue";
import { createCvReviewService } from "./application/review-service";
import { createCvUploadService } from "./application/upload-service";
import { createCvDocumentRepository } from "./repository";

/**
 * Composition root for the web side of CV import (ADR 0017): the database, the configured
 * private storage and the queue producer. The web process stores the file and sends
 * `{ documentId, userId }`; it never scans, parses or calls a model. Cached on `globalThis` so dev
 * hot reloads do not open a new pool each time.
 */
type CvImport = ReturnType<typeof createCvUploadService> & ReturnType<typeof createCvReviewService>;

const cache = globalThis as typeof globalThis & { __jobpilotCvImport?: CvImport };

function cvImport(): CvImport {
  if (!cache.__jobpilotCvImport) {
    const repository = createCvDocumentRepository(db);
    const storage = createConfiguredStorage(env);
    const queue = createCvQueue(
      createProducerQueue({
        connectionString: env.DATABASE_URL,
        maxConnections: 2,
        onError: () => log.error({ event: "queue.error", code: "queue_error" }),
      }),
    );
    cache.__jobpilotCvImport = {
      ...createCvUploadService({
        repository,
        storage,
        queue,
        snapshot: snapshotForTask(
          resolveTaskRouting({
            legacyProvider: env.LLM_PROVIDER,
            legacyModel: env.LLM_MODEL,
            cvExtractionProvider: env.CV_EXTRACTION_PROVIDER,
            cvExtractionModel: env.CV_EXTRACTION_MODEL,
            geminiModel: env.GEMINI_MODEL,
            groqModel: env.GROQ_MODEL,
            ollamaModel: env.LLM_DRAFT_MODEL ?? env.LLM_MODEL,
          }).extract_cv_profile,
        ),
      }),
      ...createCvReviewService({ repository, storage, audit: createAuditRepository(db) }),
    };
  }
  return cache.__jobpilotCvImport;
}

/** Whether CV import can run here: storage is configured (ADR 0017). */
export const isCvImportConfigured = () => createConfiguredStorage(env) !== null;

export const uploadMyCv: CvImport["uploadMyCv"] = (user, input) =>
  cvImport().uploadMyCv(user, input);
export const listMyCvDocuments: CvImport["listMyCvDocuments"] = (user) =>
  cvImport().listMyCvDocuments(user);
export const getMyCvSuggestions: CvImport["getMyCvSuggestions"] = (user, id) =>
  cvImport().getMyCvSuggestions(user, id);
export const markMyCvReviewed: CvImport["markMyCvReviewed"] = (user, id, outcome) =>
  cvImport().markMyCvReviewed(user, id, outcome);
export const settleMyCvApply: CvImport["settleMyCvApply"] = (user, id, added) =>
  cvImport().settleMyCvApply(user, id, added);
export const deleteMyCv: CvImport["deleteMyCv"] = (user, id) => cvImport().deleteMyCv(user, id);

export { CV_LIMITS, RETENTION_DAYS } from "./domain/document-state";
export type { CvErrorCode, CvStatus } from "./domain/document-state";
export type { Proposal } from "./domain/proposal";
export type { CvDocumentDto } from "./application/dto";
export type { UploadResult } from "./application/upload-service";
export type { DeleteResult } from "./application/review-service";
export { CV_STATUS_LABELS, cvErrorMessage, uploadErrorMessage } from "./messages";
