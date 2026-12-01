import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { APICallError, Output, generateText, jsonSchema } from "ai";
import { AiError } from "./errors";
import type { LlmProvider, ProviderRequest } from "./types";

/** Google's Gemini API. The only host this provider ever sends to; there is no override. */
export const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";

/** A structured extraction is a few KB; anything near this is not a valid answer. */
export const MAX_RESPONSE_CHARS = 64_000;

export type GeminiProviderOptions = {
  /** From the validated environment, passed explicitly: the SDK never reads it on its own. */
  apiKey: string;
  /** The configured model. There is no default: ADR 0009 selects one by evaluation. */
  model: string;
  /** Injectable for tests; defaults to the global `fetch`. */
  fetch?: typeof fetch;
};

/**
 * A `fetch` for one provider call: one request, to Google's API host only, redirects refused.
 * The Google provider would otherwise continue a long answer with further requests on its own
 * (`CONTINUATION`), turning one gateway call into several billed ones (ADR 0014).
 */
function oneRequestToGoogle(baseFetch: typeof fetch) {
  const guard = { used: false, refused: false, transportFailed: false };
  const guarded: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (guard.used || !url.startsWith(`${GEMINI_API_BASE}/`)) {
      guard.refused = true;
      throw new Error("Request refused.");
    }
    guard.used = true;
    try {
      return await baseFetch(input, { ...init, redirect: "error" });
    } catch (error) {
      // Recorded here because the SDK wraps only some network errors in its own type.
      guard.transportFailed = true;
      throw error;
    }
  };
  return { guard, fetch: guarded };
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
}

/** Maps any failure to a code. No SDK message, status text or response body is kept. */
function toAiError(
  error: unknown,
  request: ProviderRequest,
  guard: { refused: boolean; transportFailed: boolean },
): AiError {
  if (guard.refused) return new AiError("invalid_output");
  if (request.signal.aborted || isAbort(error)) return new AiError("timeout");
  if (guard.transportFailed) return new AiError("provider_unavailable");
  if (APICallError.isInstance(error)) {
    if (error.statusCode === 429) return new AiError("rate_limited");
    if (error.statusCode === 404) return new AiError("model_unavailable");
    return new AiError("provider_unavailable");
  }
  // Everything else comes from reading the answer (no output, unparsable JSON).
  return new AiError("invalid_output");
}

/**
 * Gemini through the Vercel AI SDK (ADR 0010). The JSON Schema goes to Gemini as structured
 * output; the gateway still validates the result with the caller's Zod schema. No retries, no
 * telemetry, no fallback. No prompt, job text, model output or exception detail is logged here.
 */
export function createGeminiProvider(options: GeminiProviderOptions): LlmProvider {
  const baseFetch = options.fetch ?? fetch;

  return {
    name: "gemini",
    model: options.model,
    // Gemini's context is far larger than any prompt the gateway's character limit allows.
    promptTokenBudget: null,

    async generateStructured(request: ProviderRequest) {
      const { guard, fetch: guardedFetch } = oneRequestToGoogle(baseFetch);
      const google = createGoogleGenerativeAI({
        apiKey: options.apiKey,
        baseURL: GEMINI_API_BASE,
        fetch: guardedFetch,
      });

      try {
        const result = await generateText({
          model: google(options.model),
          instructions: request.system,
          prompt: request.user,
          output: Output.object({
            schema: jsonSchema(request.jsonSchema as Parameters<typeof jsonSchema>[0]),
          }),
          temperature: request.temperature ?? 0,
          ...(request.maxOutputTokens ? { maxOutputTokens: request.maxOutputTokens } : {}),
          // Retries belong to the queue (gateway.ts); an SDK retry would be another billed call.
          maxRetries: 0,
          abortSignal: request.signal,
          // On by default in the SDK, recording inputs and outputs: never for this data.
          telemetry: { isEnabled: false },
        });
        // A cut-off, filtered or otherwise unfinished answer is never returned as success.
        if (result.finishReason !== "stop") throw new AiError("invalid_output");
        if (result.text.length > MAX_RESPONSE_CHARS) throw new AiError("invalid_output");
        return result.output as unknown;
      } catch (error) {
        if (error instanceof AiError) throw error;
        throw toAiError(error, request, guard);
      }
    },
  };
}
