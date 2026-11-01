/**
 * Retry and recovery policy for background drafts. Same shape as the analysis policy
 * (docs/ai-architecture.md section 10), kept separate so the two can differ.
 */
export const DRAFT_MAX_ATTEMPTS = 3;
export const DRAFT_RETRY_LIMIT = DRAFT_MAX_ATTEMPTS - 1;
export const DRAFT_RETRY_DELAY_SECONDS = 30;
export const DRAFT_RETRY_DELAY_MAX_SECONDS = 300;

/**
 * Model calls per attempt: the draft, and at most one correction when grounding removed items
 * (docs/ai-architecture.md, "Job drafts"). With three attempts a run makes at most six calls.
 */
export const DRAFT_MAX_CALLS_PER_ATTEMPT = 2;
/**
 * Generation settings. The first attempt is deterministic; a queue retry samples a little, since
 * repeating the same prompt at temperature 0 repeats the same answer. The output cap is well above
 * the largest answer the schema allows (a CV of about 2 300 characters, a letter of 4 000).
 */
export const DRAFT_TEMPERATURE = 0;
export const DRAFT_RETRY_TEMPERATURE = 0.4;
export const DRAFT_MAX_OUTPUT_TOKENS = 1_500;

const EXPIRY_MARGIN_SECONDS = 30;
export function draftExpireInSeconds(llmTimeoutMs: number): number {
  return Math.ceil(llmTimeoutMs / 1000) + EXPIRY_MARGIN_SECONDS;
}

/** An idle `processing` run can be claimed again after longer than one model call can take. */
export function reclaimProcessingAfterSeconds(llmTimeoutMs: number): number {
  return Math.ceil(llmTimeoutMs / 1000) + 10;
}

export const STALE_PENDING_SECONDS = 6 * 60;
export const ABANDONED_PENDING_SECONDS = 30 * 60;
export function staleProcessingSeconds(llmTimeoutMs: number): number {
  return draftExpireInSeconds(llmTimeoutMs) + DRAFT_RETRY_DELAY_MAX_SECONDS + 60;
}
export const STALE_SWEEP_LIMIT = 50;
