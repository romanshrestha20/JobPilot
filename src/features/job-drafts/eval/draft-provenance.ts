import { z } from "zod";
import { DEFAULT_NUM_CTX } from "@/lib/ai/ollama-provider";
import { sha256Hex, stableStringify } from "@/lib/eval/stats";
import { DRAFT_SCHEMA_VERSION } from "../domain/output";
import {
  DRAFT_MAX_ATTEMPTS,
  DRAFT_MAX_OUTPUT_TOKENS,
  DRAFT_RETRY_TEMPERATURE,
  DRAFT_TEMPERATURE,
} from "../domain/processing-policy";
import { PROMPT_VERSIONS } from "../domain/prompt";

/**
 * What is needed to repeat a run, or to explain why two runs differ: the model (name AND digest,
 * because a tag such as `llama3.2` can point at different weights over time), the prompt and
 * schema versions, the fixture set, the options, the code revision and a hash of the result.
 * It holds no job, profile or draft text.
 */

/** Bump when the checks or the report layout of the draft evaluation change. */
export const DRAFT_EVAL_VERSION = "drafts-eval.v2";

export type ModelIdentity = {
  name: string;
  /** `found`: Ollama lists the model. `not_found` / `unreachable`: the digest is unknown. */
  lookup: "found" | "not_found" | "unreachable";
  digest: string | null;
  sizeBytes: number | null;
  modifiedAt: string | null;
};

const tagsSchema = z.looseObject({
  models: z.array(
    z.looseObject({
      name: z.string(),
      digest: z.string().optional(),
      size: z.number().optional(),
      modified_at: z.string().optional(),
    }),
  ),
});

/**
 * Asks the local Ollama which model a name refers to. The caller passes the local-only `fetch`,
 * so this cannot reach another machine. Any failure gives `unreachable`; it never throws.
 */
export async function lookupModelIdentity(
  baseUrl: string,
  model: string,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<ModelIdentity> {
  const unknown = (lookup: ModelIdentity["lookup"]): ModelIdentity => ({
    name: model,
    lookup,
    digest: null,
    sizeBytes: null,
    modifiedAt: null,
  });
  try {
    const response = await fetchImpl(`${baseUrl.replace(/\/+$/, "")}/api/tags`, {
      method: "GET",
      redirect: "error",
      signal,
    });
    if (!response.ok) return unknown("unreachable");
    const parsed = tagsSchema.safeParse(await response.json());
    if (!parsed.success) return unknown("unreachable");
    // `llama3.2` and `llama3.2:latest` are the same model.
    const wanted = model.includes(":") ? model : `${model}:latest`;
    const entry = parsed.data.models.find((m) => m.name === model || m.name === wanted);
    if (!entry) return unknown("not_found");
    return {
      name: model,
      lookup: "found",
      digest: entry.digest ?? null,
      sizeBytes: entry.size ?? null,
      modifiedAt: entry.modified_at ?? null,
    };
  } catch {
    return unknown("unreachable");
  }
}

export type Provenance = {
  evalVersion: string;
  startedAt: string;
  model: ModelIdentity | null;
  promptVersions: typeof PROMPT_VERSIONS;
  outputSchemaVersion: number;
  caseSetHash: string;
  caseIds: string[];
  options: {
    runsPerCase: number;
    /** First attempt, and a queue retry. */
    temperature: number;
    retryTemperature: number;
    maxOutputTokens: number;
    maxAttempts: number;
    numCtx: number;
    timeoutMs: number;
  };
  code: { gitCommit: string | null; dirty: boolean | null };
  runtime: { node: string };
  /** Why this run cannot be repeated exactly, in words. Empty when nothing is known to differ. */
  caveats: string[];
};

export function buildProvenance(input: {
  startedAt: Date;
  model: ModelIdentity | null;
  caseSetHash: string;
  caseIds: readonly string[];
  runsPerCase: number;
  timeoutMs: number;
  /** Attempts per run; defaults to the production limit. */
  maxAttempts?: number;
  gitCommit: string | null;
  dirty: boolean | null;
  nodeVersion: string;
}): Provenance {
  const caveats: string[] = [];
  if (input.model === null) caveats.push("No model was used.");
  else if (input.model.digest === null) {
    caveats.push("The model digest is unknown: a changed model behind the same name is invisible.");
  }
  if (input.gitCommit === null) caveats.push("The code revision is unknown.");
  if (input.dirty === true) caveats.push("The working tree had uncommitted changes.");
  return {
    evalVersion: DRAFT_EVAL_VERSION,
    startedAt: input.startedAt.toISOString(),
    model: input.model,
    promptVersions: PROMPT_VERSIONS,
    outputSchemaVersion: DRAFT_SCHEMA_VERSION,
    caseSetHash: input.caseSetHash,
    caseIds: [...input.caseIds],
    options: {
      runsPerCase: input.runsPerCase,
      temperature: DRAFT_TEMPERATURE,
      retryTemperature: DRAFT_RETRY_TEMPERATURE,
      maxOutputTokens: DRAFT_MAX_OUTPUT_TOKENS,
      maxAttempts: input.maxAttempts ?? DRAFT_MAX_ATTEMPTS,
      numCtx: DEFAULT_NUM_CTX,
      timeoutMs: input.timeoutMs,
    },
    code: { gitCommit: input.gitCommit, dirty: input.dirty },
    runtime: { node: input.nodeVersion },
    caveats,
  };
}

/** Keys whose values depend on the machine's speed, not on the model's output. */
const VOLATILE = new Set(["latencyMs", "boundedMs", "slowestMs"]);

function withoutVolatile(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutVolatile);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([key]) => !VOLATILE.has(key))
        .map(([key, child]) => [key, withoutVolatile(child)]),
    );
  }
  return value;
}

/**
 * A digest of the measured results with timings removed. Two runs of the same model on the same
 * fixtures with the same code give the same digest when the model's answers are the same.
 */
export function resultHash(results: unknown): string {
  return sha256Hex(stableStringify(withoutVolatile(results)));
}
