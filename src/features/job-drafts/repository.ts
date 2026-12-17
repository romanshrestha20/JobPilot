import { and, asc, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { guardRepository } from "@/lib/db-error";
import {
  ACTIVE_STATUSES,
  DRAFT_KINDS,
  type DraftKind,
  type DraftProvider,
  type FailureCode,
} from "./domain/draft-state";
import type { DraftContent } from "./domain/output";
import type { ProviderSnapshot } from "@/lib/ai/provider-snapshot";
import { jobDraft } from "./schema";

export type DraftRecord = typeof jobDraft.$inferSelect;

export type CreatePendingOutcome =
  | { kind: "created"; record: DraftRecord }
  | { kind: "already_active"; record: DraftRecord }
  | { kind: "quota_exceeded" };

export type CompletedResult = {
  sourceAnalysisId: string;
  inputHash: string;
  promptVersion: string;
  provider: DraftProvider;
  model: string;
  content: DraftContent;
  droppedUnsupported: number;
  requestedTask?: string;
  dataClassification?: string;
  policyVersion?: string;
};

export type StaleRun = {
  id: string;
  userId: string;
  status: "pending" | "processing";
  attempts: number;
};

export type KindRuns = { latest: DraftRecord | null; latestCompleted: DraftRecord | null };

/**
 * Persistence port. Every operation takes the owner's user id and puts it in the SQL `WHERE`
 * clause: there is no way to load or change a draft by its id alone. Transitions are conditional
 * `UPDATE`s, so a duplicate or late delivery cannot move a row backwards. A method that returns
 * null changed nothing.
 */
export interface DraftRepository {
  /**
   * Inserts a `pending` run unless one is already active for the job and kind, or the user has
   * reached the daily limit. Check and insert run under one per-user lock.
   */
  createPendingForUser(
    userId: string,
    jobId: string,
    options: { kind: DraftKind; dailyLimit: number; snapshot?: ProviderSnapshot | null },
  ): Promise<CreatePendingOutcome>;
  findForUser(userId: string, draftId: string): Promise<DraftRecord | null>;
  /** The newest run and the newest completed run of each kind for one job. */
  latestForJob(userId: string, jobId: string): Promise<Record<DraftKind, KindRuns>>;
  claim(
    userId: string,
    draftId: string,
    options: { reclaimBefore: Date },
  ): Promise<DraftRecord | null>;
  release(userId: string, draftId: string, attempt: number): Promise<DraftRecord | null>;
  complete(userId: string, draftId: string, result: CompletedResult): Promise<DraftRecord | null>;
  fail(userId: string, draftId: string, code: FailureCode): Promise<DraftRecord | null>;
  /** Saves (or, with null, clears) the user's edit of a completed draft. */
  saveEdit(userId: string, draftId: string, text: string | null): Promise<DraftRecord | null>;
  /** Worker-only recovery; returns ids only, bounded by `limit`. */
  listStale(cutoffs: {
    pendingBefore: Date;
    processingBefore: Date;
    limit: number;
  }): Promise<StaleRun[]>;
  failIfStale(
    userId: string,
    draftId: string,
    code: FailureCode,
    unchangedSince: Date,
  ): Promise<DraftRecord | null>;
}

const QUOTA_WINDOW = sql`interval '24 hours'`;

export function createDraftRepository(db: PostgresJsDatabase): DraftRepository {
  // Database failures are replaced by sanitized errors (see src/lib/db-error.ts).
  return guardRepository({
    async createPendingForUser(userId, jobId, { kind, dailyLimit, snapshot }) {
      return db.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${`job_draft:${userId}`}, 0))`,
        );

        const [active] = await tx
          .select()
          .from(jobDraft)
          .where(
            and(
              eq(jobDraft.userId, userId),
              eq(jobDraft.jobId, jobId),
              eq(jobDraft.kind, kind),
              inArray(jobDraft.status, [...ACTIVE_STATUSES]),
            ),
          )
          .limit(1);
        if (active) return { kind: "already_active", record: active };

        // A run that never reached the queue is not the user's use of the model.
        const [{ used }] = await tx
          .select({ used: sql<number>`count(*)::int` })
          .from(jobDraft)
          .where(
            and(
              eq(jobDraft.userId, userId),
              sql`${jobDraft.createdAt} > now() - ${QUOTA_WINDOW}`,
              sql`${jobDraft.failureCode} is distinct from 'enqueue_failed'`,
            ),
          );
        if (used >= dailyLimit) return { kind: "quota_exceeded" };

        const [record] = await tx
          .insert(jobDraft)
          .values({
            userId,
            jobId,
            kind,
            provider: snapshot?.provider ?? null,
            model: snapshot?.model ?? null,
            requestedTask:
              snapshot?.task ??
              (kind === "cv_tailoring" ? "draft_cv_tailoring" : "draft_cover_letter"),
            dataClassification: snapshot?.dataClassification ?? "candidate_data",
            policyVersion: snapshot?.policyVersion ?? "cloud-routing-v1",
          })
          .returning();
        return { kind: "created", record };
      });
    },

    async findForUser(userId, draftId) {
      const [row] = await db
        .select()
        .from(jobDraft)
        .where(and(eq(jobDraft.id, draftId), eq(jobDraft.userId, userId)))
        .limit(1);
      return row ?? null;
    },

    async latestForJob(userId, jobId) {
      const result = {} as Record<DraftKind, KindRuns>;
      for (const kind of DRAFT_KINDS) {
        const owned = and(
          eq(jobDraft.userId, userId),
          eq(jobDraft.jobId, jobId),
          eq(jobDraft.kind, kind),
        );
        const newestFirst = [desc(jobDraft.createdAt), desc(jobDraft.id)];
        const [latest] = await db
          .select()
          .from(jobDraft)
          .where(owned)
          .orderBy(...newestFirst)
          .limit(1);
        if (!latest) {
          result[kind] = { latest: null, latestCompleted: null };
        } else if (latest.status === "completed") {
          result[kind] = { latest, latestCompleted: latest };
        } else {
          const [latestCompleted] = await db
            .select()
            .from(jobDraft)
            .where(and(owned, eq(jobDraft.status, "completed")))
            .orderBy(...newestFirst)
            .limit(1);
          result[kind] = { latest, latestCompleted: latestCompleted ?? null };
        }
      }
      return result;
    },

    async claim(userId, draftId, { reclaimBefore }) {
      const [row] = await db
        .update(jobDraft)
        .set({
          status: "processing",
          attempts: sql`${jobDraft.attempts} + 1`,
          startedAt: sql`now()`,
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(jobDraft.id, draftId),
            eq(jobDraft.userId, userId),
            or(
              eq(jobDraft.status, "pending"),
              and(eq(jobDraft.status, "processing"), lt(jobDraft.updatedAt, reclaimBefore)),
            ),
          ),
        )
        .returning();
      return row ?? null;
    },

    async release(userId, draftId, attempt) {
      const [row] = await db
        .update(jobDraft)
        .set({ status: "pending", updatedAt: sql`now()` })
        .where(
          and(
            eq(jobDraft.id, draftId),
            eq(jobDraft.userId, userId),
            eq(jobDraft.status, "processing"),
            eq(jobDraft.attempts, attempt),
          ),
        )
        .returning();
      return row ?? null;
    },

    async complete(userId, draftId, result) {
      const [row] = await db
        .update(jobDraft)
        .set({
          status: "completed",
          sourceAnalysisId: result.sourceAnalysisId,
          inputHash: result.inputHash,
          promptVersion: result.promptVersion,
          provider: result.provider,
          requestedTask: result.requestedTask,
          dataClassification: result.dataClassification,
          policyVersion: result.policyVersion,
          model: result.model,
          content: result.content,
          droppedUnsupported: result.droppedUnsupported,
          completedAt: sql`now()`,
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(jobDraft.id, draftId),
            eq(jobDraft.userId, userId),
            eq(jobDraft.status, "processing"),
          ),
        )
        .returning();
      return row ?? null;
    },

    async fail(userId, draftId, code) {
      const [row] = await db
        .update(jobDraft)
        .set({ status: "failed", failureCode: code, updatedAt: sql`now()` })
        .where(
          and(
            eq(jobDraft.id, draftId),
            eq(jobDraft.userId, userId),
            inArray(jobDraft.status, [...ACTIVE_STATUSES]),
          ),
        )
        .returning();
      return row ?? null;
    },

    async saveEdit(userId, draftId, text) {
      const [row] = await db
        .update(jobDraft)
        .set({ editedText: text, updatedAt: sql`now()` })
        .where(
          and(
            eq(jobDraft.id, draftId),
            eq(jobDraft.userId, userId),
            eq(jobDraft.status, "completed"),
          ),
        )
        .returning();
      return row ?? null;
    },

    async listStale({ pendingBefore, processingBefore, limit }) {
      const rows = await db
        .select({
          id: jobDraft.id,
          userId: jobDraft.userId,
          status: jobDraft.status,
          attempts: jobDraft.attempts,
        })
        .from(jobDraft)
        .where(
          or(
            and(eq(jobDraft.status, "pending"), lt(jobDraft.updatedAt, pendingBefore)),
            and(eq(jobDraft.status, "processing"), lt(jobDraft.updatedAt, processingBefore)),
          ),
        )
        .orderBy(asc(jobDraft.updatedAt), asc(jobDraft.id))
        .limit(limit);
      return rows.map((row) => ({ ...row, status: row.status as StaleRun["status"] }));
    },

    async failIfStale(userId, draftId, code, unchangedSince) {
      const [row] = await db
        .update(jobDraft)
        .set({ status: "failed", failureCode: code, updatedAt: sql`now()` })
        .where(
          and(
            eq(jobDraft.id, draftId),
            eq(jobDraft.userId, userId),
            inArray(jobDraft.status, [...ACTIVE_STATUSES]),
            lt(jobDraft.updatedAt, unchangedSince),
          ),
        )
        .returning();
      return row ?? null;
    },
  });
}
