import { LocalModelRequiredError } from "@/lib/ai/local-gateway";
import type { AiGateway } from "@/lib/ai/types";
import { type Logger, log as defaultLogger } from "@/lib/log";
import { type FailureCode, isRetryableFailure } from "../domain/draft-state";
import { storedPromptVersion } from "../domain/correction";
import { hasUsableProfile, hashModelInput } from "../domain/model-input";
import { DRAFT_MAX_ATTEMPTS, reclaimProcessingAfterSeconds } from "../domain/processing-policy";
import { PROMPT_VERSIONS } from "../domain/prompt";
import type { DraftRepository } from "../repository";
import { type DraftPayload, draftPayloadSchema } from "./draft-queue";
import { generateDraft } from "./generate-draft";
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
  /** The task-selected candidate gateway. Local Ollama is allowed only in explicit local/test mode. */
  getGateway: (task?: "draft_cv_tailoring" | "draft_cover_letter") => AiGateway;
  /** Checked in the worker against durable, purpose-specific consent before profile data is read. */
  authorizeCandidateData?: (
    userId: string,
    task: "draft_cv_tailoring" | "draft_cover_letter",
  ) => Promise<void>;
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
 *
 * Failures are told apart: a transient provider fault (unreachable, missing model, timeout) and
 * a malformed answer go back to the queue while attempts remain; a well-formed answer that keeps
 * nothing after the one correction call ends as `unsupported_content` and is not retried.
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

      // 1. Authorize and construct the selected provider before reading candidate data.
      let gateway: AiGateway;
      try {
        await deps.authorizeCandidateData?.(
          userId,
          kind === "cv_tailoring" ? "draft_cv_tailoring" : "draft_cover_letter",
        );
        gateway = getGateway(kind === "cv_tailoring" ? "draft_cv_tailoring" : "draft_cover_letter");
      } catch (error) {
        if (error instanceof LocalModelRequiredError) return failRun("local_only_required");
        if (error instanceof Error && error.message.startsWith("candidate_ai_")) {
          return failRun("local_only_required");
        }
        throw error;
      }

      // 2. Reload everything as the owner.
      const loaded = await loadSource(sources, userId, claimed.jobId);
      if (!loaded.ok) return failRun(loaded.missing === "job" ? "job_missing" : "needs_analysis");
      const { source, analysisId } = loaded;
      if (!hasUsableProfile(source.profile)) return failRun("insufficient_profile");

      // 3. The allowlisted input, a draft call and at most one correction call, every answer
      //    grounded in the supplied facts before anything is kept (generate-draft.ts).
      const result = await generateDraft({
        gateway,
        kind,
        source,
        findSkillKeys,
        attempt,
        onCorrection: (reasons, dropped) =>
          logger.info({
            event: "draft.correction",
            code: reasons[0],
            droppedUnsupported: dropped,
            ...ids,
          }),
        allowedProviders: ["ollama", "gemini", "groq"],
      });
      if (!result.ok) {
        // A well-formed answer with nothing supported is final; so is a non-local answer.
        return result.code === "unsupported_content" || result.code === "local_only_required"
          ? failRun(result.code)
          : retryOrFail(result.code);
      }

      // 4. Store only what passed grounding, with its provenance.
      const { pass, corrected } = result;
      if (pass.grounded === null) return failRun("unsupported_content");
      const ownSummary = pass.kind === "cv_tailoring" && pass.grounded.ownSummary;
      const ownParagraph = pass.kind === "cover_letter" && pass.grounded.ownParagraph === true;
      const promptVersion = storedPromptVersion(
        PROMPT_VERSIONS[kind],
        corrected,
        ownSummary,
        ownParagraph,
      );
      const done = await repository.complete(userId, draftId, {
        sourceAnalysisId: analysisId,
        inputHash: hashModelInput(result.input),
        promptVersion,
        provider: result.provider === "demo" ? "ollama" : result.provider,
        model: result.model,
        content: pass.grounded.content,
        droppedUnsupported: pass.grounded.dropped,
      });
      if (!done) return { kind: "skipped", reason: "lost_race" };
      logger.info({
        event: "draft.completed",
        provider: result.provider,
        promptVersion,
        durationMs: result.latencyMs,
        droppedUnsupported: pass.grounded.dropped,
        ...ids,
      });
      return { kind: "completed" };
    },
  };
}

export type DraftProcessor = ReturnType<typeof createDraftProcessor>;
