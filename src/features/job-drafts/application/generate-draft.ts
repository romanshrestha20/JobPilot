import type { AiGateway, ProviderAdapterName } from "@/lib/ai/types";
import {
  type CorrectionReason,
  type GroundedPass,
  combinePasses,
  correctionReasons,
} from "../domain/correction";
import type { DraftKind, FailureCode } from "../domain/draft-state";
import {
  type DropReason,
  type GroundingContext,
  buildGroundingContext,
  groundCover,
  groundCv,
  mentionsCandidateSkill,
  withOwnParagraph,
} from "../domain/grounding";
import { type DraftSource, type ModelInput, buildModelInput } from "../domain/model-input";
import {
  type CoverOutput,
  type CvOutput,
  coverOutputSchema,
  cvOutputSchema,
} from "../domain/output";
import {
  DRAFT_MAX_OUTPUT_TOKENS,
  DRAFT_RETRY_TEMPERATURE,
  DRAFT_TEMPERATURE,
} from "../domain/processing-policy";
import { TASKS, buildCorrectionPrompt, buildDraftPrompt } from "../domain/prompt";

/** One model call and what came of it. `output` is the schema-valid answer, before grounding. */
export type DraftCall =
  | { purpose: "draft" | "correction"; ok: false; code: FailureCode }
  | {
      purpose: "draft" | "correction";
      ok: true;
      output: CvOutput | CoverOutput;
      pass: GroundedPass;
      model: string;
      provider: ProviderAdapterName;
      latencyMs: number;
    };

export type GenerateOutcome =
  | {
      ok: true;
      /** The storable result: `pass.grounded` is never null here. */
      pass: GroundedPass;
      /** Something of the correction call is in the result. */
      corrected: boolean;
      model: string;
      provider: ProviderAdapterName;
      latencyMs: number;
      calls: DraftCall[];
      input: ModelInput;
    }
  | {
      ok: false;
      /**
       * `local_only_required` and `unsupported_content` end the run; the provider codes and
       * `invalid_output` may be retried by the queue (`isRetryableFailure`).
       */
      code: FailureCode;
      calls: DraftCall[];
      input: ModelInput;
    };

export type GenerateDraftInput = {
  gateway: AiGateway;
  kind: DraftKind;
  source: DraftSource;
  findSkillKeys: (text: string) => string[];
  /** 1 for the first attempt; later attempts sample a little (`DRAFT_RETRY_TEMPERATURE`). */
  attempt: number;
  /** Called before the correction call, with codes only. */
  onCorrection?: (reasons: CorrectionReason[], dropped: number) => void;
  allowedProviders?: readonly ProviderAdapterName[];
};

/**
 * One attempt at a draft, shared by the worker and the evaluation harness so both run exactly
 * the same steps: the allowlisted input, one draft call, grounding, and at most one correction
 * call when grounding removed items (the same input plus fixed guidance per reason; the rejected
 * text is never sent back), whose answer is grounded again and combined with the first.
 *
 * At most two model calls. It never throws for an expected failure and stores nothing.
 */
export async function generateDraft(args: GenerateDraftInput): Promise<GenerateOutcome> {
  const { gateway, kind, source, findSkillKeys } = args;
  const input = buildModelInput(source);
  const ctx: GroundingContext = buildGroundingContext(input, source, findSkillKeys);
  const settings = {
    maxOutputTokens: DRAFT_MAX_OUTPUT_TOKENS,
    temperature: args.attempt > 1 ? DRAFT_RETRY_TEMPERATURE : DRAFT_TEMPERATURE,
  };
  const calls: DraftCall[] = [];

  const call = async (
    purpose: DraftCall["purpose"],
    prompt: { system: string; user: string },
  ): Promise<DraftCall> => {
    const request = { task: TASKS[kind], ...prompt, sourceText: "", ...settings };
    const result =
      kind === "cv_tailoring"
        ? await gateway.generateStructured({ ...request, schema: cvOutputSchema })
        : await gateway.generateStructured({ ...request, schema: coverOutputSchema });
    let made: DraftCall;
    // Only Gemini reports `rate_limited`, and drafts never use it (ADR 0012 is not accepted), so
    // the draft failure codes stay as they are.
    if (!result.ok) {
      made = {
        purpose,
        ok: false,
        code: result.code === "rate_limited" ? "provider_unavailable" : result.code,
      };
    }
    // Accept only the provider selected by the worker route. The default remains Ollama for the
    // local/test compatibility path; production Gemini/Groq routes are explicitly allowlisted.
    else if (
      !(args.allowedProviders ?? ["ollama"]).includes(result.meta.provider) ||
      !result.meta.model
    ) {
      made = { purpose, ok: false, code: "local_only_required" };
    } else {
      // The gateway already validated the shape; checking again keeps this function safe alone.
      const reasons: DropReason[] = [];
      let output: CvOutput | CoverOutput | null = null;
      let pass: GroundedPass | null = null;
      if (kind === "cv_tailoring") {
        const parsed = cvOutputSchema.safeParse(result.data);
        if (parsed.success) {
          output = parsed.data;
          pass = { kind, grounded: groundCv(parsed.data, ctx, source, reasons), reasons };
        }
      } else {
        const parsed = coverOutputSchema.safeParse(result.data);
        if (parsed.success) {
          output = parsed.data;
          const grounded = groundCover(parsed.data, ctx, source.job.company, reasons);
          pass = { kind, grounded, reasons };
        }
      }
      made =
        output && pass
          ? {
              purpose,
              ok: true,
              output,
              pass,
              model: result.meta.model,
              provider: result.meta.provider,
              latencyMs: result.meta.latencyMs,
            }
          : { purpose, ok: false, code: "invalid_output" };
    }
    calls.push(made);
    return made;
  };

  const first = await call("draft", buildDraftPrompt(kind, input));
  if (!first.ok) return { ok: false, code: first.code, calls, input };

  let pass = first.pass;
  let corrected = false;
  let latencyMs = first.latencyMs;
  const count = (prefix: string) => input.facts.filter((f) => f.id.startsWith(prefix)).length;
  const namesCandidateSkill = (text: string) => mentionsCandidateSkill(text, ctx);
  const reasons = correctionReasons(first.pass, {
    evidenceFacts: count("evidence:"),
    skillFacts: count("skill:"),
    namesCandidateSkill,
  });
  if (reasons.length > 0) {
    args.onCorrection?.(reasons, first.pass.grounded?.dropped ?? first.pass.reasons.length);
    const second = await call("correction", buildCorrectionPrompt(kind, input, reasons));
    if (second.ok) {
      latencyMs += second.latencyMs;
      ({ pass, corrected } = combinePasses(first.pass, second.pass, namesCandidateSkill));
    } else if (second.code === "local_only_required" || first.pass.grounded === null) {
      // Nothing usable yet and the correction failed: a transient fault may be retried.
      return { ok: false, code: second.code, calls, input };
    }
  }
  // A well-formed answer with nothing supported, even after the correction.
  if (pass.grounded === null) return { ok: false, code: "unsupported_content", calls, input };
  // A letter that says nothing about the candidate's work gets a paragraph of their own facts.
  if (pass.kind === "cover_letter" && pass.grounded !== null) {
    pass = { ...pass, grounded: withOwnParagraph(pass.grounded, ctx, namesCandidateSkill) };
  }
  return {
    ok: true,
    pass,
    corrected,
    model: first.model,
    provider: first.provider,
    latencyMs,
    calls,
    input,
  };
}
