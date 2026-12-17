import { z } from "zod";
import { type Logger, log as defaultLogger } from "@/lib/log";
import {
  DRAFT_DAILY_LIMIT,
  DRAFT_KINDS,
  EDITED_TEXT_MAX,
  type DraftKind,
  type DraftProvider,
  type DraftStatus,
  type FailureCode,
  userCanRetry,
} from "../domain/draft-state";
import { hasUsableProfile } from "../domain/model-input";
import { type DraftContent, parseContent } from "../domain/output";
import { renderDraftText } from "../domain/render";
import type { DraftRecord, DraftRepository } from "../repository";
import { fingerprint, loadSource } from "./load-source";
import type { DraftQueue, DraftSources, ModelAvailability } from "./ports";
import type { ProviderSnapshot } from "@/lib/ai/provider-snapshot";

/** What callers receive. Omits `userId`, the input hash and the source analysis id. */
export type DraftDto = {
  id: string;
  jobId: string;
  kind: DraftKind;
  status: DraftStatus;
  failureCode: FailureCode | null;
  canRetry: boolean;
  attempts: number;
  provider: DraftProvider | null;
  model: string | null;
  promptVersion: string | null;
  content: DraftContent | null;
  /** The generated draft as text. */
  text: string | null;
  /** The user's edit, when they saved one. */
  editedText: string | null;
  droppedUnsupported: number;
  /** True when the job's title, company or requirements, or the profile fields used, changed. */
  outdated: boolean;
  queuedAt: Date;
  completedAt: Date | null;
  createdAt: Date;
};

export type KindView = { latest: DraftDto | null; current: DraftDto | null };

export type DraftsView = {
  /** Whether a local model is configured. Says nothing about the model being reachable. */
  model: ModelAvailability;
  hasAnalysis: boolean;
  hasProfile: boolean;
  kinds: Record<DraftKind, KindView>;
};

export type RequestDraftResult =
  | { ok: true; draft: DraftDto; created: boolean }
  /** A missing job, a malformed id and someone else's job are all the same answer. */
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "local_model_required" }
  | { ok: false; reason: "needs_analysis" }
  | { ok: false; reason: "insufficient_profile" }
  | { ok: false; reason: "quota_exceeded"; limit: number }
  | { ok: false; reason: "enqueue_failed" };

export type SaveEditResult =
  | { ok: true; draft: DraftDto }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "invalid"; message: string };

const idSchema = z.uuid();
const kindSchema = z.enum(DRAFT_KINDS);

const editedTextSchema = z
  .string()
  .transform((value) => value.replace(/\r\n?/g, "\n").trim())
  .pipe(
    z
      .string()
      .min(1, "The draft is empty. Use Reset to go back to the generated text.")
      .max(EDITED_TEXT_MAX, `A draft can have at most ${EDITED_TEXT_MAX} characters.`)
      // Line breaks and tabs are fine; NUL and other control characters never are.
      .refine((value) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value), {
        message: "The draft contains invalid characters.",
      }),
  );

function constraintCode(error: unknown): string | undefined {
  const cause = (error as { cause?: { code?: unknown } } | null)?.cause;
  const code = cause?.code ?? (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}

export type DraftServiceDeps = {
  repository: DraftRepository;
  sources: DraftSources;
  queue: DraftQueue;
  /** Static check that a local model is configured; no connection is made. */
  modelCheck: () => ModelAvailability;
  dailyLimit?: number;
  logger?: Logger;
  snapshotForKind?: (kind: DraftKind) => ProviderSnapshot | null;
};

/**
 * Use cases for the signed-in user's own drafts. Callers pass the authenticated user; the owner
 * id is never taken from input. Every read and write is scoped to that user in SQL, and the job
 * is read as that same user, so someone else's id behaves exactly like one that does not exist.
 *
 * A request reads the profile only to learn whether there is anything to write from; it is
 * never handed to the queue. The queue gets `{ draftId, userId }`.
 */
export function createDraftService(deps: DraftServiceDeps) {
  const { repository, sources, queue, modelCheck } = deps;
  const dailyLimit = deps.dailyLimit ?? DRAFT_DAILY_LIMIT;
  const logger = deps.logger ?? defaultLogger;

  function toDto(record: DraftRecord, currentHash: string | null): DraftDto {
    const kind = record.kind as DraftKind;
    let status = record.status as DraftStatus;
    let failureCode = record.failureCode as FailureCode | null;
    let content: DraftContent | null = null;

    if (status === "completed") {
      content = parseContent(kind, record.content);
      if (!content) {
        // A stored result that no longer matches the schema is never shown.
        logger.error({ event: "draft.stored_result_invalid", draftId: record.id });
        status = "failed";
        failureCode = "invalid_output";
      }
    }

    return {
      id: record.id,
      jobId: record.jobId,
      kind,
      status,
      failureCode,
      canRetry: status === "failed" && failureCode !== null && userCanRetry(failureCode),
      attempts: record.attempts,
      provider: record.provider as DraftProvider | null,
      model: record.model,
      promptVersion: record.promptVersion,
      content,
      text: content ? renderDraftText(content) : null,
      editedText: content ? record.editedText : null,
      droppedUnsupported: record.droppedUnsupported,
      outdated: content !== null && (currentHash === null || currentHash !== record.inputHash),
      queuedAt: record.queuedAt,
      completedAt: record.completedAt,
      createdAt: record.createdAt,
    };
  }

  return {
    async requestDraft(
      user: { id: string },
      jobId: unknown,
      kind: unknown,
    ): Promise<RequestDraftResult> {
      const parsedId = idSchema.safeParse(jobId);
      const parsedKind = kindSchema.safeParse(kind);
      if (!parsedId.success || !parsedKind.success) return { ok: false, reason: "not_found" };

      const job = await sources.jobHeader(user.id, parsedId.data);
      if (!job) return { ok: false, reason: "not_found" };

      // Refuse before any profile data is read when no local model is configured.
      if (!modelCheck().ok) return { ok: false, reason: "local_model_required" };

      if (!(await sources.requirements(user.id, parsedId.data))) {
        return { ok: false, reason: "needs_analysis" };
      }
      if (!hasUsableProfile(await sources.profile(user.id))) {
        return { ok: false, reason: "insufficient_profile" };
      }

      let outcome;
      try {
        outcome = await repository.createPendingForUser(user.id, parsedId.data, {
          kind: parsedKind.data,
          dailyLimit,
          snapshot: deps.snapshotForKind?.(parsedKind.data),
        });
      } catch (error) {
        // The job vanished between the read and the insert; the composite foreign key refused.
        if (constraintCode(error) === "23503") return { ok: false, reason: "not_found" };
        throw error;
      }
      if (outcome.kind === "quota_exceeded") {
        logger.warn({ event: "draft.quota_exceeded", userId: user.id, jobId: parsedId.data });
        return { ok: false, reason: "quota_exceeded", limit: dailyLimit };
      }
      if (outcome.kind === "already_active") {
        return { ok: true, draft: toDto(outcome.record, null), created: false };
      }

      try {
        await queue.enqueue({ draftId: outcome.record.id, userId: user.id });
      } catch {
        await repository.fail(user.id, outcome.record.id, "enqueue_failed");
        logger.error({
          event: "draft.enqueue_failed",
          code: "enqueue_failed",
          userId: user.id,
          jobId: parsedId.data,
          draftId: outcome.record.id,
        });
        return { ok: false, reason: "enqueue_failed" };
      }
      return { ok: true, draft: toDto(outcome.record, null), created: true };
    },

    /** The drafts of a job, or null when the job is not the user's. */
    async getView(user: { id: string }, jobId: unknown): Promise<DraftsView | null> {
      const parsedId = idSchema.safeParse(jobId);
      if (!parsedId.success) return null;
      const loaded = await loadSource(sources, user.id, parsedId.data);
      if (!loaded.ok && loaded.missing === "job") return null;

      const hash = loaded.ok ? fingerprint(loaded.source) : null;
      const runs = await repository.latestForJob(user.id, parsedId.data);
      const kinds = {} as Record<DraftKind, KindView>;
      for (const kind of DRAFT_KINDS) {
        const { latest, latestCompleted } = runs[kind];
        const current = latestCompleted ? toDto(latestCompleted, hash) : null;
        kinds[kind] = {
          latest: latest
            ? latest.id === latestCompleted?.id
              ? current
              : toDto(latest, hash)
            : null,
          current,
        };
      }
      return {
        model: modelCheck(),
        hasAnalysis: loaded.ok,
        hasProfile: loaded.ok && hasUsableProfile(loaded.source.profile),
        kinds,
      };
    },

    /** Saves the user's edit of a completed draft (text only; the generated draft is kept). */
    async saveEdit(user: { id: string }, draftId: unknown, text: unknown): Promise<SaveEditResult> {
      const parsedId = idSchema.safeParse(draftId);
      if (!parsedId.success) return { ok: false, reason: "not_found" };
      const parsed = editedTextSchema.safeParse(text);
      if (!parsed.success) {
        // A non-owner is told "not found" whatever they submit.
        if (!(await repository.findForUser(user.id, parsedId.data))) {
          return { ok: false, reason: "not_found" };
        }
        return {
          ok: false,
          reason: "invalid",
          message: parsed.error.issues[0]?.message ?? "The draft could not be saved.",
        };
      }
      const record = await repository.saveEdit(user.id, parsedId.data, parsed.data);
      return record ? { ok: true, draft: toDto(record, null) } : { ok: false, reason: "not_found" };
    },

    /** Removes the user's edit, so the generated text is shown again. */
    async resetEdit(user: { id: string }, draftId: unknown): Promise<SaveEditResult> {
      const parsedId = idSchema.safeParse(draftId);
      if (!parsedId.success) return { ok: false, reason: "not_found" };
      const record = await repository.saveEdit(user.id, parsedId.data, null);
      return record ? { ok: true, draft: toDto(record, null) } : { ok: false, reason: "not_found" };
    },
  };
}

export type DraftService = ReturnType<typeof createDraftService>;
