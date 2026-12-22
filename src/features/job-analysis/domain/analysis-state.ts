/**
 * Lifecycle of one analysis run (docs/ai-architecture.md section 8.2). Shared by the table's
 * CHECK constraints and the state machine, so the database and the code cannot disagree.
 */
export const ANALYSIS_STATUSES = ["pending", "processing", "completed", "failed"] as const;
export type AnalysisStatus = (typeof ANALYSIS_STATUSES)[number];

/** A run that has not reached a terminal state; at most one per job exists at a time. */
export const ACTIVE_STATUSES = [
  "pending",
  "processing",
] as const satisfies readonly AnalysisStatus[];

/**
 * Why a run ended in `failed`. Never carries provider text, only this code.
 * - `timeout`, `provider_unavailable`, `model_unavailable`, `invalid_output`, `rate_limited`:
 *   the cause of the last attempt, kept when retries run out (ADR 0014).
 * - `provider_changed`: the configured provider is not the one this run was requested (and, for
 *   an external provider, approved) for. Nothing was sent (ADR 0011).
 * - `retries_exhausted`: every attempt was used without a result and no cause was recorded
 *   (the worker stopped answering, or the queue delivered past the limit).
 * - `enqueue_failed`: the queue never took, or never ran, the job.
 * - `job_missing`: the job was deleted or is not the owner's. `empty_input`: the job exists but
 *   its description has no usable text.
 */
export const FAILURE_CODES = [
  "provider_unavailable",
  "model_unavailable",
  "timeout",
  "invalid_output",
  "too_long",
  "enqueue_failed",
  "job_missing",
  "empty_input",
  "retries_exhausted",
  "rate_limited",
  "provider_changed",
] as const;
export type FailureCode = (typeof FAILURE_CODES)[number];

/** Where the extraction came from; `demo` results are labelled as such in the UI. */
export const ANALYSIS_PROVIDERS = ["ollama", "gemini", "groq", "demo"] as const;

/** Providers that receive the job text outside this machine: each run needs the user's approval. */
export const EXTERNAL_ANALYSIS_PROVIDERS = [
  "gemini",
  "groq",
] as const satisfies readonly AnalysisProvider[];

export function isExternalProvider(provider: AnalysisProvider): boolean {
  return (EXTERNAL_ANALYSIS_PROVIDERS as readonly string[]).includes(provider);
}
export type AnalysisProvider = (typeof ANALYSIS_PROVIDERS)[number];

export function isAnalysisProvider(provider: string): provider is AnalysisProvider {
  return (ANALYSIS_PROVIDERS as readonly string[]).includes(provider);
}

/** Failures a new attempt could fix. The others are permanent for this input. */
export const RETRYABLE_FAILURES = [
  "provider_unavailable",
  "model_unavailable",
  "timeout",
  "invalid_output",
  "rate_limited",
] as const satisfies readonly FailureCode[];

export function isRetryableFailure(code: FailureCode): boolean {
  return (RETRYABLE_FAILURES as readonly string[]).includes(code);
}

/** Failures a new run cannot fix, so the UI does not offer Retry for them. */
export const PERMANENT_FAILURES = [
  "too_long",
  "job_missing",
  "empty_input",
] as const satisfies readonly FailureCode[];

/** Whether the user may start a new run after this failure (including a lost queue). */
export function userCanRetry(code: FailureCode): boolean {
  return !(PERMANENT_FAILURES as readonly string[]).includes(code);
}

/**
 * Runs one user may request in a rolling 24-hour window: any run created in the last 24 hours
 * counts, so there is no midnight reset (docs/ai-architecture.md section 13, item 8).
 */
export const ANALYSIS_DAILY_LIMIT = 20;
