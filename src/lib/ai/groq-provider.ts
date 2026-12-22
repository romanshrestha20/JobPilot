import { z } from "zod";
import { AiError } from "./errors";
import type { LlmProvider, ProviderRequest } from "./types";

/** Groq's OpenAI-compatible inference endpoint. It is intentionally not configurable. */
export const GROQ_API_BASE = "https://api.groq.com/openai/v1";

/** Structured answers are small; a larger response is not a usable extraction. */
export const MAX_RESPONSE_CHARS = 64_000;

/** Models documented by Groq as supporting strict structured outputs. Keep this allowlist explicit. */
export const GROQ_STRICT_STRUCTURED_MODELS = [
  "openai/gpt-oss-20b",
  "openai/gpt-oss-120b",
  "qwen/qwen3.8-27b",
  "meta-models/muse-spark-open",
] as const;

export function supportsGroqStrictStructuredOutput(model: string): boolean {
  return (GROQ_STRICT_STRUCTURED_MODELS as readonly string[]).includes(model);
}

export type GroqProviderOptions = {
  /** Server-side API key, supplied explicitly so the provider never reads process.env itself. */
  apiKey: string;
  /** Model selected by the deployment's evaluation and configuration. */
  model: string;
  /** Injectable for tests; defaults to the global `fetch`. */
  fetch?: typeof fetch;
};

const chatResponseSchema = z.object({
  choices: z.array(
    z.object({
      finish_reason: z.string().nullable().optional(),
      message: z.object({ content: z.string().nullable() }),
    }),
  ),
});

type ChatResponse = z.output<typeof chatResponseSchema>;

function isAbort(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
}

function responseCode(
  status: number,
): "model_unavailable" | "rate_limited" | "timeout" | "provider_unavailable" {
  if (status === 404) return "model_unavailable";
  if (status === 429) return "rate_limited";
  if (status === 408) return "timeout";
  return "provider_unavailable";
}

function schemaName(task: ProviderRequest["task"]): string {
  return `jobpilot_${task.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
}

/**
 * Groq's OpenAI-compatible API. The provider sends one request, never retries, and returns only
 * parsed JSON; the gateway remains responsible for the caller's Zod validation. `strict: true`
 * asks supported Groq models to enforce the supplied schema, while gateway validation remains the
 * safety boundary for models that do not support strict structured outputs.
 */
export function createGroqProvider(options: GroqProviderOptions): LlmProvider {
  if (!supportsGroqStrictStructuredOutput(options.model)) {
    throw new Error("GROQ_MODEL must support strict structured outputs.");
  }
  const doFetch = options.fetch ?? fetch;
  const endpoint = `${GROQ_API_BASE}/chat/completions`;

  return {
    name: "groq",
    model: options.model,
    promptTokenBudget: null,

    async generateStructured(request: ProviderRequest) {
      if (request.signal.aborted) throw new AiError("timeout");

      let response: Response;
      try {
        response = await doFetch(endpoint, {
          method: "POST",
          headers: {
            authorization: `Bearer ${options.apiKey}`,
            "content-type": "application/json",
          },
          redirect: "error",
          signal: request.signal,
          body: JSON.stringify({
            model: options.model,
            messages: [
              { role: "system", content: request.system },
              { role: "user", content: request.user },
            ],
            temperature: request.temperature ?? 0,
            ...(request.maxOutputTokens ? { max_tokens: request.maxOutputTokens } : {}),
            response_format: {
              type: "json_schema",
              json_schema: {
                name: schemaName(request.task),
                strict: true,
                schema: request.jsonSchema,
              },
            },
          }),
        });
      } catch (error) {
        throw new AiError(isAbort(error) ? "timeout" : "provider_unavailable");
      }

      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new AiError(responseCode(response.status));
      }

      let text: string;
      try {
        text = await response.text();
      } catch (error) {
        throw new AiError(isAbort(error) ? "timeout" : "provider_unavailable");
      }
      if (text.length > MAX_RESPONSE_CHARS) throw new AiError("invalid_output");

      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        throw new AiError("invalid_output");
      }
      const parsed = chatResponseSchema.safeParse(body);
      if (!parsed.success || parsed.data.choices.length !== 1) {
        throw new AiError("invalid_output");
      }

      const choice: ChatResponse["choices"][number] = parsed.data.choices[0];
      if (choice.finish_reason !== "stop" || choice.message.content === null) {
        throw new AiError("invalid_output");
      }
      if (choice.message.content.length > MAX_RESPONSE_CHARS) {
        throw new AiError("invalid_output");
      }
      try {
        return JSON.parse(choice.message.content) as unknown;
      } catch {
        throw new AiError("invalid_output");
      }
    },
  };
}
