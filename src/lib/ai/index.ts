import "server-only";
import { env } from "@/lib/env";
import type { DemoHandlers } from "./demo-provider";
import { createProviderFromConfig, draftModelName } from "./factory";
import { createAiGateway } from "./gateway";
import { checkDraftModel, createLocalOllamaGateway } from "./local-gateway";
import type { AiGateway } from "./types";

/**
 * Gateway for the configured provider (`LLM_PROVIDER`). Feature modules call this instead of
 * building provider clients. `demoHandlers` are only used when the demo provider is
 * configured. Created on demand, so importing this module never touches the model.
 */
export function createConfiguredGateway(demoHandlers: DemoHandlers): AiGateway {
  return createAiGateway({
    provider: createProviderFromConfig(
      {
        provider: env.LLM_PROVIDER,
        model: env.LLM_MODEL,
        ollamaUrl: env.OLLAMA_URL,
        nodeEnv: env.NODE_ENV,
        geminiApiKey: env.GEMINI_API_KEY,
        geminiModel: env.GEMINI_MODEL,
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
  return createLocalOllamaGateway({
    ollamaUrl: env.OLLAMA_URL,
    model: draftModel(),
    timeoutMs: env.LLM_TIMEOUT_MS,
  });
}

/** Whether drafts can run with the current configuration (no connection is made). */
export function checkConfiguredDraftModel() {
  return checkDraftModel({ ollamaUrl: env.OLLAMA_URL, model: draftModel() });
}

const draftModel = () => draftModelName({ draftModel: env.LLM_DRAFT_MODEL, model: env.LLM_MODEL });

export { LocalModelRequiredError } from "./local-gateway";
export type { DraftModelProblem } from "./local-gateway";
export { AI_ERROR_CODES, AI_ERROR_MESSAGES, AiError } from "./errors";
export type { AiErrorCode } from "./errors";
export type { AiGateway, AiResult, AiTask, LlmProvider } from "./types";
