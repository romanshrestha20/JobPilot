import type { FailureCode } from "@/features/job-drafts";

/** Shown on the Drafts card before anything can be generated. It must stay true to the code. */
export const PRIVACY_NOTICE =
  "Generating a draft sends part of your profile (headline, summary, years of experience, languages, and your skills with the level, years and evidence you wrote) and this job's title, company and extracted requirements to the AI model running on this computer. Your name, e-mail, location and the job description are not sent, and nothing leaves this machine. Nothing is generated until you press a button.";

export const AI_ASSISTED_NOTICE =
  "AI-assisted draft. It may contain mistakes or wording that does not fit you. Read it, edit it and check every claim before you use it.";

/** What the user reads for each failure code. Fixed text: no provider message or draft content. */
export const FAILURE_MESSAGES: Record<FailureCode, string> = {
  provider_unavailable:
    "The local AI model could not be reached. Check that Ollama is running. Nothing was saved.",
  model_unavailable: "The configured AI model is not available in Ollama. Nothing was saved.",
  timeout: "The draft took too long and was stopped. Nothing was saved.",
  invalid_output:
    "The AI returned a draft that could not be read, so it was discarded. Nothing was saved. Try again.",
  unsupported_content:
    "The AI wrote sentences your profile does not support, so they were removed and nothing was left to save. Add evidence to your skills (what you did with each one) and try again.",
  too_long:
    "There is too much profile text to send in one request. Shorten some skill evidence and try again.",
  local_only_required:
    "AI drafting is currently unavailable. Cloud processing is disabled until the required privacy authorization and consent are active. Nothing was sent.",
  insufficient_profile:
    "Your profile has nothing to write from yet. Add a headline, a summary or some skills first.",
  needs_analysis: "Analyse this job first, so the draft can use its requirements.",
  job_missing: "This job is no longer available.",
  enqueue_failed: "The draft could not be started because the background service is not running.",
  retries_exhausted: "The draft did not finish after several attempts. Nothing was saved.",
};

/** Why the model setting blocks drafts. Never repeats the configured address. */
export function modelProblemMessage(problem: string): string {
  if (problem === "no_model") {
    return "Drafts need a chat model. Set LLM_DRAFT_MODEL (or LLM_MODEL) to a model installed in your local Ollama.";
  }
  return "Drafts only run on an Ollama on this computer. Set OLLAMA_URL to a localhost address, such as http://localhost:11434.";
}

export function quotaMessage(limit: number): string {
  return `You have reached the limit of ${limit} drafts in 24 hours. Try again later.`;
}

/** The CV summary is the candidate's own profile text, because the model's did not pass the checks. */
export const OWN_SUMMARY_NOTICE =
  "The summary is your own profile summary, because the one the AI wrote said more than your profile supports.";

export function usesOwnSummary(promptVersion: string | null): boolean {
  return promptVersion?.endsWith("+own-summary") ?? false;
}

/** A letter paragraph is the candidate's own evidence or skills, because the AI's did not pass. */
export const OWN_PARAGRAPH_NOTICE =
  "One paragraph repeats your own evidence word for word, because what the AI wrote about your work said more than your profile supports.";

export function usesOwnParagraph(promptVersion: string | null): boolean {
  return promptVersion?.endsWith("+own-paragraph") ?? false;
}
