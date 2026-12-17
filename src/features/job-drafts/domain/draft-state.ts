/** The two drafts a job can have. Each has its own runs, so one never blocks the other. */
export const DRAFT_KINDS = ["cv_tailoring", "cover_letter"] as const;
export type DraftKind = (typeof DRAFT_KINDS)[number];

export const DRAFT_KIND_LABELS: Record<DraftKind, string> = {
  cv_tailoring: "CV tailoring",
  cover_letter: "Cover letter",
};

/** Lifecycle of one run; the table's CHECK constraints use the same lists. */
export const DRAFT_STATUSES = ["pending", "processing", "completed", "failed"] as const;
export type DraftStatus = (typeof DRAFT_STATUSES)[number];

/** A run that has not reached a terminal state; at most one per job and kind exists. */
export const ACTIVE_STATUSES = ["pending", "processing"] as const satisfies readonly DraftStatus[];

/**
 * Why a run ended `failed`. Never carries provider text or draft content, only this code.
 * - `local_only_required`: the model endpoint is not verified local, or no model is configured.
 *   Nothing was read from the profile and nothing was sent.
 * - `insufficient_profile` / `needs_analysis`: the profile has nothing to write from, or the job
 *   has no completed analysis. The user can fix either and generate again.
 * - `invalid_output`: the answer was not usable JSON for the schema (malformed, cut off, wrong
 *   shape). A new attempt may get a well-formed answer.
 * - `unsupported_content`: the answer was well-formed, but after the one correction call nothing
 *   it wrote was supported by the candidate's facts. Not retried automatically: the same profile
 *   would be checked by the same rules; more evidence in the profile is what helps.
 */
export const FAILURE_CODES = [
  "provider_unavailable",
  "model_unavailable",
  "timeout",
  "invalid_output",
  "unsupported_content",
  "too_long",
  "local_only_required",
  "insufficient_profile",
  "needs_analysis",
  "job_missing",
  "enqueue_failed",
  "retries_exhausted",
] as const;
export type FailureCode = (typeof FAILURE_CODES)[number];

/** Failures a new attempt of the same run could fix. */
export const RETRYABLE_FAILURES = [
  "provider_unavailable",
  "model_unavailable",
  "timeout",
  "invalid_output",
] as const satisfies readonly FailureCode[];

export function isRetryableFailure(code: FailureCode): boolean {
  return (RETRYABLE_FAILURES as readonly string[]).includes(code);
}

/** Whether the user may ask again after this failure. Only a deleted job is final. */
export function userCanRetry(code: FailureCode): boolean {
  return code !== "job_missing";
}

/** Runs one user may request in a rolling 24 hours; each one occupies the local model. */
export const DRAFT_DAILY_LIMIT = 20;

/** Where a draft came from. Drafts are only ever written by a local Ollama model. */
export const DRAFT_PROVIDERS = ["ollama", "gemini", "groq"] as const;
export type DraftProvider = (typeof DRAFT_PROVIDERS)[number];

/** Longest text a user may save as an edit. */
export const EDITED_TEXT_MAX = 12_000;
