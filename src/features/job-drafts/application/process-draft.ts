import { LocalModelRequiredError } from "@/lib/ai/local-gateway";
import type { AiGateway } from "@/lib/ai/types";
import { type Logger, log as defaultLogger } from "@/lib/log";
import { type FailureCode, isRetryableFailure } from "../domain/draft-state";
import {
  type GroundingContext,
  buildGroundingContext,
  groundCover,
  groundCv,
} from "../domain/grounding";
import { buildModelInput, hasUsableProfile, hashModelInput } from "../domain/model-input";
import { coverOutputSchema, cvOutputSchema } from "../domain/output";
import { DRAFT_MAX_ATTEMPTS, reclaimProcessingAfterSeconds } from "../domain/processing-policy";
import { PROMPT_VERSIONS, TASKS, buildDraftPrompt } from "../domain/prompt";
import type { DraftRepository } from "../repository";
import { type DraftPayload, draftPayloadSchema } from "./draft-queue";
import { loadSource } from "./load-source";
import type { DraftSources } from "./ports";

export type ProcessOutcome =
  | { kind: "completed" }
  | { kind: "failed"; code: FailureCode }
  | { kind: "skipped"; reason: "invalid_payload" | "not_found" | "not_claimable" | "lost_race" }
  /** A retryable failure with attempts left: the caller must make the queue deliver it again. */
  | { kind: "retry"; code: FailureCode };

export type ProcessorDeps = {
  repository: DraftRepository;
  sources: DraftSources;
  /** The local-only gateway. Must throw `LocalModelRequiredError` unless the endpoint is local. */
  getGateway: () => AiGateway;
  findSkillKeys: (text: string) => string[];
  llmTimeoutMs: number;
  maxAttempts?: number;
  now?: () => Date;
  logger?: Logger;
};

/**
 * The worker use case. Safe to run twice for the same delivery: every write is a conditional
 * transition. It never throws for an expected failure; it returns an outcome.
 *
 * Order matters for privacy: the payload is validated, the run is claimed, and the local-only
 * gateway is obtained BEFORE any job, requirement or profile data is read. If the endpoint is
 * not verified local, nothing has been loaded and nothing is sent. Everything is then read from
 * the database as the run's owner; the queue message carried ids only. Prompts, candidate facts
 * and generated text are never logged.
 */
export function createDraftProcessor(deps: ProcessorDeps) {
  const { repository, sources, getGateway, findSkillKeys } = deps;
  const maxAttempts = deps.maxAttempts ?? DRAFT_MAX_ATTEMPTS;
  const logger = deps.logger ?? defaultLogger;
  const now = deps.now ?? (() => new Date());
  const reclaimAfterMs = reclaimProcessingAfterSeconds(deps.llmTimeoutMs) * 1000;

  return {
    async process(rawPayload: unknown): Promise<ProcessOutcome> {
      const payload = draftPayloadSchema.safeParse(rawPayload);
      if (!payload.success) {
        logger.warn({ event: "draft.invalid_payload" });
        return { kind: "skipped", reason: "invalid_payload" };
      }
      const { draftId, userId }: DraftPayload = payload.data;

      const existing = await repository.findForUser(userId, draftId);
      if (!existing) return { kind: "skipped", reason: "not_found" };
      if (existing.status === "completed" || existing.status === "failed") {
        return { kind: "skipped", reason: "not_claimable" };
      }

      const claimed = await repository.claim(userId, draftId, {
        reclaimBefore: new Date(now().getTime() - reclaimAfterMs),
      });
      if (!claimed) return { kind: "skipped", reason: "not_claimable" };
      const attempt = claimed.attempts;
      const kind = claimed.kind as "cv_tailoring" | "cover_letter";
      const ids = { userId, draftId, jobId: claimed.jobId, draftKind: kind, attempt };

      const failRun = async (code: FailureCode): Promise<ProcessOutcome> => {
        const row = await repository.fail(userId, draftId, code);
        if (!row) return { kind: "skipped", reason: "lost_race" };
        logger.warn({ event: "draft.failed", code, ...ids });
        return { kind: "failed", code };
      };
      const retryOrFail = async (code: FailureCode): Promise<ProcessOutcome> => {
        if (isRetryableFailure(code) && attempt < maxAttempts) {
          const released = await repository.release(userId, draftId, attempt);
          if (!released) return { kind: "skipped", reason: "lost_race" };
          logger.warn({ event: "draft.retry", code, ...ids });
          return { kind: "retry", code };
        }
        return failRun(code);
      };

      if (attempt > maxAttempts) return failRun("retries_exhausted");

      // 1. Local-only first. Nothing about the candidate has been read yet.
      let gateway: AiGateway;
      try {
        gateway = getGateway();
      } catch (error) {
        if (error instanceof LocalModelRequiredError) return failRun("local_only_required");
        throw error;
      }

      // 2. Reload everything as the owner.
      const loaded = await loadSource(sources, userId, claimed.jobId);
      if (!loaded.ok) return failRun(loaded.missing === "job" ? "job_missing" : "needs_analysis");
      const { source, analysisId } = loaded;
      if (!hasUsableProfile(source.profile)) return failRun("insufficient_profile");

      // 3. The allowlisted input, the prompt and one model call.
      const input = buildModelInput(source);
      const { system, user } = buildDraftPrompt(kind, input);
      const request = { task: TASKS[kind], system, user, sourceText: "" };
      const result =
        kind === "cv_tailoring"
          ? await gateway.generateStructured({ ...request, schema: cvOutputSchema })
          : await gateway.generateStructured({ ...request, schema: coverOutputSchema });
      if (!result.ok) return retryOrFail(result.code);
      // Candidate data only ever goes to Ollama; any other answer is not accepted.
      if (result.meta.provider !== "ollama" || !result.meta.model) {
        return failRun("local_only_required");
      }

      // 4. Ground the output in the supplied facts.
      const ctx: GroundingContext = buildGroundingContext(input, source, findSkillKeys);
      // The gateway already validated the shape; checking again keeps this function safe on its own.
      let grounded;
      if (kind === "cv_tailoring") {
        const output = cvOutputSchema.safeParse(result.data);
        grounded = output.success ? groundCv(output.data, ctx, source) : null;
      } else {
        const output = coverOutputSchema.safeParse(result.data);
        grounded = output.success ? groundCover(output.data, ctx, source.job.company) : null;
      }
      if (!grounded) return retryOrFail("invalid_output");

      const done = await repository.complete(userId, draftId, {
        sourceAnalysisId: analysisId,
        inputHash: hashModelInput(input),
        promptVersion: PROMPT_VERSIONS[kind],
        provider: "ollama",
        model: result.meta.model,
        content: grounded.content,
        droppedUnsupported: grounded.dropped,
      });
      if (!done) return { kind: "skipped", reason: "lost_race" };
      logger.info({
        event: "draft.completed",
        provider: "ollama",
        durationMs: result.meta.latencyMs,
        droppedUnsupported: grounded.dropped,
        ...ids,
      });
      return { kind: "completed" };
    },
  };
}

export type DraftProcessor = ReturnType<typeof createDraftProcessor>;
