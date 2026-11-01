import { checkLocalEndpoint, type LocalEndpointProblem } from "./local-endpoint";
import { createLocalOnlyFetch, type LocalFetchDeps } from "./local-fetch";
import { createAiGateway } from "./gateway";
import { createOllamaProvider, type OllamaProviderOptions } from "./ollama-provider";
import type { Logger } from "@/lib/log";
import type { AiGateway } from "./types";

export type DraftModelProblem = "no_model" | LocalEndpointProblem;

export type DraftModelConfig = { ollamaUrl: string; model: string | undefined };

export type DraftModelCheck =
  { ok: true; baseUrl: string; model: string } | { ok: false; problem: DraftModelProblem };

/**
 * Whether drafts can run at all: a model is named and the endpoint is a local one. This is the
 * static half of the local-only rule (the other half is enforced on every connection by
 * `createLocalOnlyFetch`). `LLM_PROVIDER` plays no part: drafts never use the demo provider.
 */
export function checkDraftModel(config: DraftModelConfig): DraftModelCheck {
  if (!config.model) return { ok: false, problem: "no_model" };
  const endpoint = checkLocalEndpoint(config.ollamaUrl);
  if (!endpoint.ok) return { ok: false, problem: endpoint.problem };
  return { ok: true, baseUrl: config.ollamaUrl, model: config.model };
}

/** Thrown when drafts are not allowed to run. The message is fixed and names no value. */
export class LocalModelRequiredError extends Error {
  readonly problem: DraftModelProblem;
  constructor(problem: DraftModelProblem) {
    super("Drafts need a local Ollama model.");
    this.name = "LocalModelRequiredError";
    this.problem = problem;
  }
}

export type LocalGatewayOptions = DraftModelConfig & {
  timeoutMs: number;
  logger?: Logger;
  transport?: LocalFetchDeps;
  /** For measurement (the evaluation harness): Ollama's counts and timings per answer. */
  onTimings?: OllamaProviderOptions["onTimings"];
};

/**
 * The only gateway that may carry candidate data. It always uses Ollama through the local-only
 * transport and fails closed (throws) when the endpoint or model is not acceptable.
 */
export function createLocalOllamaGateway(options: LocalGatewayOptions): AiGateway {
  const check = checkDraftModel(options);
  if (!check.ok) throw new LocalModelRequiredError(check.problem);
  return createAiGateway({
    provider: createOllamaProvider({
      baseUrl: check.baseUrl,
      model: check.model,
      fetch: createLocalOnlyFetch(options.transport),
      onTimings: options.onTimings,
    }),
    timeoutMs: options.timeoutMs,
    logger: options.logger,
  });
}
