import "server-only";
import { env } from "@/lib/env";
import type { DemoHandlers } from "./demo-provider";
import { createProviderFromConfig, draftModelName } from "./factory";
import { createAiGateway } from "./gateway";
import {
  checkDraftModel,
  createLocalOllamaGateway,
  LocalModelRequiredError,
} from "./local-gateway";
import {
  resolvePersistedJobAnalysisRoute,
  resolveTaskRouting,
  type TaskRoutingConfig,
} from "./task-routing";
import type { AiGateway, AiTask } from "./types";

/**
 * Gateway for the configured provider (`LLM_PROVIDER`). Feature modules call this instead of
 * building provider clients. `demoHandlers` are only used when the demo provider is
 * configured. Created on demand, so importing this module never touches the model.
 */
export function createConfiguredGateway(demoHandlers: DemoHandlers): AiGateway {
  const selected = resolvePersistedJobAnalysisRoute({
    legacyProvider: env.LLM_PROVIDER,
    legacyModel: env.LLM_MODEL,
    jobAnalysisProvider: env.JOB_ANALYSIS_PROVIDER,
    jobAnalysisModel: env.JOB_ANALYSIS_MODEL,
    geminiModel: env.GEMINI_MODEL,
    groqModel: env.GROQ_MODEL,
    ollamaModel: env.LLM_MODEL,
  });
  return createAiGateway({
    provider: createProviderFromConfig(
      {
        provider: selected.provider,
        model: selected.model ?? undefined,
        ollamaUrl: env.OLLAMA_URL,
        nodeEnv: env.NODE_ENV,
        geminiApiKey: env.GEMINI_API_KEY,
        geminiModel: selected.model ?? env.GEMINI_MODEL,
        groqApiKey: env.GROQ_API_KEY,
        groqModel: selected.model ?? env.GROQ_MODEL,
      },
      demoHandlers,
    ),
    timeoutMs: env.LLM_TIMEOUT_MS,
  });
}

/**
 * The gateway for job drafts, the only one that may receive candidate data. It ignores
 * `LLM_PROVIDER`: it always uses the configured Ollama, and only if that endpoint is local. The
 * model is `LLM_DRAFT_MODEL`, or `LLM_MODEL` when that is unset.
 * Throws `LocalModelRequiredError` otherwise, before any profile data has been read.
 */
export function createLocalDraftGateway(): AiGateway {
  if (!env.LOCAL_CANDIDATE_AI_ENABLED) {
    throw new LocalModelRequiredError("no_model");
  }
  return createLocalOllamaGateway({
    ollamaUrl: env.OLLAMA_URL,
    model: draftModel(),
    timeoutMs: env.LLM_TIMEOUT_MS,
  });
}

/**
 * The gateway for CV extraction (ADR 0017), the second use of candidate data. The same rule as
 * drafts: the configured Ollama only, verified local on every connection, the draft model, and
 * no Gemini path. Throws `LocalModelRequiredError` before anything is read.
 */
export function createLocalCvGateway(): AiGateway {
  if (!env.LOCAL_CANDIDATE_AI_ENABLED) {
    throw new LocalModelRequiredError("no_model");
  }
  return createLocalOllamaGateway({
    ollamaUrl: env.OLLAMA_URL,
    model: draftModel(),
    timeoutMs: env.LLM_TIMEOUT_MS,
  });
}

/** Creates the explicitly selected candidate-data gateway for one task. */
export function createCandidateGateway(
  task: Extract<
    AiTask,
    "extract_cv_profile" | "draft_cv_tailoring" | "draft_cover_letter" | "onboarding_conversation"
  >,
): AiGateway {
  const routing = resolveTaskRouting({
    legacyProvider: env.LLM_PROVIDER,
    legacyModel: env.LLM_MODEL,
    cvExtractionProvider: env.CV_EXTRACTION_PROVIDER,
    cvExtractionModel: env.CV_EXTRACTION_MODEL,
    cvTailoringProvider: env.CV_TAILORING_PROVIDER,
    cvTailoringModel: env.CV_TAILORING_MODEL,
    coverLetterProvider: env.COVER_LETTER_PROVIDER,
    coverLetterModel: env.COVER_LETTER_MODEL,
    onboardingProvider: env.ONBOARDING_PROVIDER,
    onboardingModel: env.ONBOARDING_MODEL,
    geminiModel: env.GEMINI_MODEL,
    groqModel: env.GROQ_MODEL,
    ollamaModel: env.LLM_DRAFT_MODEL ?? env.LLM_MODEL,
  } satisfies TaskRoutingConfig);
  const selected = routing[task];
  if (selected.provider === "disabled") throw new Error("candidate_ai_unavailable");
  if (selected.dataClassification !== "candidate_data") throw new Error("candidate_ai_policy");
  if (
    (selected.provider === "gemini" || selected.provider === "groq") &&
    !env.CANDIDATE_CLOUD_AI_APPROVED
  ) {
    throw new Error("candidate_ai_cloud_disabled");
  }
  if (selected.provider === "ollama") return createLocalDraftGateway();
  return createAiGateway({
    provider: createProviderFromConfig(
      {
        provider: selected.provider,
        model: selected.model ?? undefined,
        ollamaUrl: env.OLLAMA_URL,
        nodeEnv: env.NODE_ENV,
        geminiApiKey: env.GEMINI_API_KEY,
        geminiModel: selected.model ?? env.GEMINI_MODEL,
        groqApiKey: env.GROQ_API_KEY,
        groqModel: selected.model ?? env.GROQ_MODEL,
      },
      {},
    ),
    timeoutMs: env.LLM_TIMEOUT_MS,
  });
}

/** Whether drafts can run with the current configuration (no connection is made). */
export function checkConfiguredDraftModel() {
  const routing = resolveTaskRouting({
    legacyProvider: env.LLM_PROVIDER,
    legacyModel: env.LLM_MODEL,
    cvTailoringProvider: env.CV_TAILORING_PROVIDER,
    cvTailoringModel: env.CV_TAILORING_MODEL,
    coverLetterProvider: env.COVER_LETTER_PROVIDER,
    coverLetterModel: env.COVER_LETTER_MODEL,
    geminiModel: env.GEMINI_MODEL,
    groqModel: env.GROQ_MODEL,
    ollamaModel: env.LLM_DRAFT_MODEL ?? env.LLM_MODEL,
  });
  const cloud = [routing.draft_cv_tailoring, routing.draft_cover_letter].find(
    (route) =>
      (route.provider === "gemini" || route.provider === "groq") &&
      env.CANDIDATE_CLOUD_AI_APPROVED &&
      route.model,
  );
  if (cloud) return { ok: true as const, model: cloud.model ?? "cloud" };
  return checkDraftModel({ ollamaUrl: env.OLLAMA_URL, model: draftModel() });
}

const draftModel = () => draftModelName({ draftModel: env.LLM_DRAFT_MODEL, model: env.LLM_MODEL });

export { LocalModelRequiredError } from "./local-gateway";
export type { DraftModelProblem } from "./local-gateway";
export { AI_ERROR_CODES, AI_ERROR_MESSAGES, AiError } from "./errors";
export type { AiErrorCode } from "./errors";
export type { AiGateway, AiResult, AiTask, LlmProvider } from "./types";
