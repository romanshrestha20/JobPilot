import type { FailureCode } from "@/features/job-analysis";

/**
 * What the user reads for each failure code. Fixed text only: provider messages, model output
 * and exception text never reach the page. Every message says nothing was saved, because a
 * failed run never stores a partial or unchecked result.
 */
export const FAILURE_MESSAGES: Record<FailureCode, string> = {
  provider_unavailable: "The AI service could not be reached. Nothing was saved.",
  model_unavailable: "The configured AI model is not available right now. Nothing was saved.",
  timeout: "The analysis took too long and was stopped. Nothing was saved.",
  invalid_output: "The AI returned an answer that could not be used, so it was discarded.",
  too_long: "This job description is too long to analyse.",
  empty_input: "This job has no description text to analyse.",
  job_missing: "This job is no longer available to analyse.",
  enqueue_failed:
    "The analysis could not be started because the background service is not running.",
  retries_exhausted: "The analysis did not finish after several attempts. Nothing was saved.",
  rate_limited:
    "The AI provider's usage limit was reached, so the analysis stopped after several attempts. Nothing was saved. Try again later.",
  provider_changed:
    "The AI provider changed after you asked for this analysis, so it was not run and the job text was not sent. Nothing was saved.",
};

/** Failures fixed by editing the job, after which the user may analyse again. */
export const EDIT_THEN_RETRY: readonly FailureCode[] = ["too_long", "empty_input"];

/** Shown with every analysis button when the provider is external (ADR 0011). */
export const EXTERNAL_ANALYSIS_NOTICE =
  "Analysing sends this job's description to Google (Gemini) to extract its requirements. No profile data is sent.";

export const EXTERNAL_ANALYSIS_CONFIRM_LABEL = "Send this job description to Google for analysis";

export const APPROVAL_REQUIRED_MESSAGE =
  "Tick the box to confirm that this job description may be sent to Google. Nothing was sent.";

export function quotaMessage(limit: number): string {
  return `You have reached the limit of ${limit} analyses in 24 hours. Try again later.`;
}
