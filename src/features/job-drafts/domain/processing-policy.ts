/**
 * Retry and recovery policy for background drafts. Same shape as the analysis policy
 * (docs/ai-architecture.md section 10), kept separate so the two can differ.
 */
export const DRAFT_MAX_ATTEMPTS = 3;
export const DRAFT_RETRY_LIMIT = DRAFT_MAX_ATTEMPTS - 1;
export const DRAFT_RETRY_DELAY_SECONDS = 30;
export const DRAFT_RETRY_DELAY_MAX_SECONDS = 300;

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
