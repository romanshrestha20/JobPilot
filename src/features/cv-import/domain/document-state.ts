/**
 * The life of one uploaded CV (ADR 0017). The row in `cv_document` is the state machine; every
 * transition is a conditional UPDATE in the repository.
 *
 *   pending ─▶ scanning ─▶ extracting ─▶ ready
 *      │           │            │
 *      └───────────┴────────────┴─▶ rejected (the file itself is unacceptable) | failed
 */
export const CV_STATUSES = [
  "pending",
  "scanning",
  "extracting",
  "ready",
  "rejected",
  "failed",
] as const;
export type CvStatus = (typeof CV_STATUSES)[number];

/** Being worked on: at most one queue job, and recovery watches these. */
export const ACTIVE_STATUSES = ["pending", "scanning", "extracting"] as const;

/** The file itself is unacceptable; uploading it again will not help. */
export const REJECTION_CODES = [
  "malware_detected",
  "unsupported_file",
  "password_protected",
  "too_many_pages",
  "too_much_text",
  "no_text",
  "unreadable_file",
] as const;

/** Something on our side went wrong; trying again later may work. */
export const FAILURE_CODES = [
  "scan_unavailable",
  "storage_unavailable",
  "file_missing",
  "local_only_required",
  "model_unavailable",
  "extraction_failed",
  "nothing_found",
  "retries_exhausted",
  "enqueue_failed",
] as const;

export type RejectionCode = (typeof REJECTION_CODES)[number];
export type FailureCode = (typeof FAILURE_CODES)[number];
export type CvErrorCode = RejectionCode | FailureCode;
export const CV_ERROR_CODES: readonly CvErrorCode[] = [...REJECTION_CODES, ...FAILURE_CODES];

export function isRejection(code: CvErrorCode): code is RejectionCode {
  return (REJECTION_CODES as readonly string[]).includes(code);
}

/** Transient: the queue delivers the job again while attempts remain. */
export function isRetryable(code: CvErrorCode): boolean {
  return (
    code === "scan_unavailable" ||
    code === "storage_unavailable" ||
    code === "model_unavailable" ||
    code === "extraction_failed"
  );
}

export const CV_LIMITS = {
  maxBytes: 5 * 1024 * 1024,
  maxPages: 10,
  maxTextChars: 20_000,
  maxStoredDocuments: 3,
  maxUploadsPerDay: 10,
  fileNameMax: 200,
} as const;

/** Days a CV's file, text and suggestions are kept after review (or after becoming ready). */
export const RETENTION_DAYS = 30;

export const CV_MAX_ATTEMPTS = 3;
export const CV_RETRY_DELAY_SECONDS = 30;
export const CV_RETRY_DELAY_MAX_SECONDS = 300;

/** Scanning plus parsing plus one model call, with margin. */
export function cvExpireInSeconds(llmTimeoutMs: number): number {
  return Math.ceil(llmTimeoutMs / 1000) + 120;
}
