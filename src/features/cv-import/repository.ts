import { and, asc, desc, eq, inArray, isNotNull, lt, or, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { guardRepository } from "@/lib/db-error";
import { auditEvent } from "@/lib/schema";
import {
  ACTIVE_STATUSES,
  type CvErrorCode,
  RETENTION_DAYS,
  isRejection,
} from "./domain/document-state";
import type { CvFileKind } from "./domain/file-type";
import type { Proposal } from "./domain/proposal";
import { cvDocument } from "./schema";

export type CvDocumentRecord = typeof cvDocument.$inferSelect;

export type NewCvDocument = {
  id: string;
  fileKind: CvFileKind;
  displayName: string;
  sizeBytes: number;
  storageKey: string;
};

export type CreateOutcome =
  | { kind: "created"; record: CvDocumentRecord }
  | { kind: "too_many_stored" }
  | { kind: "daily_limit" };

export type StaleDocument = {
  id: string;
  userId: string;
  status: string;
  attempts: number;
  updatedAt: Date;
  storageKey: string | null;
};
export type DueDocument = { id: string; userId: string; storageKey: string | null };

const RETENTION = sql.raw(`interval '${RETENTION_DAYS} days'`);

/**
 * Persistence port of `cv-import`. Every user-facing method takes the owner's id and puts it in
 * the SQL `WHERE`; the two sweep methods (`listStale`, `listDueForPurge`) are for the worker and
 * return ids only. Transitions are conditional updates, so a duplicate or late delivery changes
 * nothing; a method that returns null changed nothing.
 */
export interface CvDocumentRepository {
  /**
   * Inserts a `pending` document and its `cv.uploaded` audit row, under a per-user lock, unless
   * the user already stores the maximum or uploaded the daily maximum.
   */
  createPending(
    userId: string,
    document: NewCvDocument,
    limits: { maxStored: number; maxPerDay: number },
  ): Promise<CreateOutcome>;
  findForUser(userId: string, id: string): Promise<CvDocumentRecord | null>;
  /** Newest first; bounded (a user stores at most a handful). */
  listForUser(userId: string, limit: number): Promise<CvDocumentRecord[]>;
  claim(
    userId: string,
    id: string,
    options: { reclaimBefore: Date },
  ): Promise<CvDocumentRecord | null>;
  markExtracting(userId: string, id: string, text: string): Promise<CvDocumentRecord | null>;
  release(userId: string, id: string, attempt: number): Promise<CvDocumentRecord | null>;
  complete(
    userId: string,
    id: string,
    result: { proposal: Proposal; promptVersion: string; model: string },
  ): Promise<CvDocumentRecord | null>;
  /**
   * Ends an active document as `rejected` or `failed`. With `fileDeleted` the stored file is
   * already gone; without, the key is kept and the document is due for purge at once, so the
   * retention sweep deletes the file.
   */
  end(
    userId: string,
    id: string,
    code: CvErrorCode,
    options: { fileDeleted: boolean },
  ): Promise<CvDocumentRecord | null>;
  /**
   * Records the review of a ready document once; restarts the retention clock. For "applied" this
   * is the claim taken before any profile write, so a second submission finds nothing to apply;
   * the `cv.applied` audit row is written when the apply settles (`reopenReview` undoes a claim
   * that added nothing). "dismissed" is final and audited here.
   */
  markReviewed(
    userId: string,
    id: string,
    outcome: "applied" | "dismissed",
  ): Promise<CvDocumentRecord | null>;
  /** Releases an "applied" claim that added nothing, so the user can correct and resubmit. */
  reopenReview(userId: string, id: string): Promise<boolean>;
  /** Deletes the row (text and suggestions with it). The stored file must be deleted first. */
  delete(userId: string, id: string): Promise<boolean>;
  listStale(cutoffs: {
    pendingBefore: Date;
    activeBefore: Date;
    limit: number;
  }): Promise<StaleDocument[]>;
  listDueForPurge(now: Date, limit: number): Promise<DueDocument[]>;
}

export function createCvDocumentRepository(db: PostgresJsDatabase): CvDocumentRepository {
  const owned = (userId: string, id: string) =>
    and(eq(cvDocument.id, id), eq(cvDocument.userId, userId));

  return guardRepository({
    async createPending(userId, document, { maxStored, maxPerDay }) {
      return db.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${`cv_document:${userId}`}, 0))`,
        );
        const [{ stored }] = await tx
          .select({ stored: sql<number>`count(*)::int` })
          .from(cvDocument)
          .where(eq(cvDocument.userId, userId));
        if (stored >= maxStored) return { kind: "too_many_stored" as const };
        // Uploads are counted from the audit trail, so deleting a CV does not reset the limit.
        const [{ uploads }] = await tx
          .select({ uploads: sql<number>`count(*)::int` })
          .from(auditEvent)
          .where(
            and(
              eq(auditEvent.userId, userId),
              eq(auditEvent.event, "cv.uploaded"),
              sql`${auditEvent.createdAt} > now() - interval '24 hours'`,
            ),
          );
        if (uploads >= maxPerDay) return { kind: "daily_limit" as const };

        const [record] = await tx
          .insert(cvDocument)
          .values({ ...document, userId, consentedAt: sql`now()` })
          .returning();
        await tx
          .insert(auditEvent)
          .values({ userId, event: "cv.uploaded", subjectId: document.id });
        return { kind: "created" as const, record };
      });
    },

    async findForUser(userId, id) {
      const [row] = await db.select().from(cvDocument).where(owned(userId, id)).limit(1);
      return row ?? null;
    },

    async listForUser(userId, limit) {
      return db
        .select()
        .from(cvDocument)
        .where(eq(cvDocument.userId, userId))
        .orderBy(desc(cvDocument.createdAt), desc(cvDocument.id))
        .limit(limit);
    },

    async claim(userId, id, { reclaimBefore }) {
      const [row] = await db
        .update(cvDocument)
        .set({
          status: "scanning",
          attempts: sql`${cvDocument.attempts} + 1`,
          updatedAt: sql`now()`,
        })
        .where(
          and(
            owned(userId, id),
            or(
              eq(cvDocument.status, "pending"),
              and(
                inArray(cvDocument.status, ["scanning", "extracting"]),
                lt(cvDocument.updatedAt, reclaimBefore),
              ),
            ),
          ),
        )
        .returning();
      return row ?? null;
    },

    async markExtracting(userId, id, text) {
      const [row] = await db
        .update(cvDocument)
        .set({ status: "extracting", extractedText: text, updatedAt: sql`now()` })
        .where(and(owned(userId, id), eq(cvDocument.status, "scanning")))
        .returning();
      return row ?? null;
    },

    async release(userId, id, attempt) {
      const [row] = await db
        .update(cvDocument)
        .set({ status: "pending", updatedAt: sql`now()` })
        .where(
          and(
            owned(userId, id),
            inArray(cvDocument.status, ["scanning", "extracting"]),
            eq(cvDocument.attempts, attempt),
          ),
        )
        .returning();
      return row ?? null;
    },

    async complete(userId, id, result) {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(cvDocument)
          .set({
            status: "ready",
            proposal: result.proposal,
            promptVersion: result.promptVersion,
            model: result.model,
            readyAt: sql`now()`,
            purgeAfter: sql`now() + ${RETENTION}`,
            updatedAt: sql`now()`,
          })
          .where(and(owned(userId, id), eq(cvDocument.status, "extracting")))
          .returning();
        if (row) await tx.insert(auditEvent).values({ userId, event: "cv.ready", subjectId: id });
        return row ?? null;
      });
    },

    async end(userId, id, code, { fileDeleted } = { fileDeleted: false }) {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(cvDocument)
          .set({
            status: isRejection(code) ? "rejected" : "failed",
            failureCode: code,
            ...(fileDeleted ? { storageKey: null } : {}),
            extractedText: null,
            purgeAfter: fileDeleted ? sql`now() + ${RETENTION}` : sql`now()`,
            updatedAt: sql`now()`,
          })
          .where(and(owned(userId, id), inArray(cvDocument.status, [...ACTIVE_STATUSES])))
          .returning();
        if (row && isRejection(code)) {
          await tx.insert(auditEvent).values({ userId, event: "cv.rejected", subjectId: id });
        }
        return row ?? null;
      });
    },

    async markReviewed(userId, id, outcome) {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(cvDocument)
          .set({
            reviewOutcome: outcome,
            reviewedAt: sql`now()`,
            purgeAfter: sql`now() + ${RETENTION}`,
            updatedAt: sql`now()`,
          })
          .where(
            and(
              owned(userId, id),
              eq(cvDocument.status, "ready"),
              sql`${cvDocument.reviewedAt} IS NULL`,
              isNotNull(cvDocument.proposal),
            ),
          )
          .returning();
        if (row && outcome === "dismissed") {
          await tx.insert(auditEvent).values({ userId, event: "cv.dismissed", subjectId: id });
        }
        return row ?? null;
      });
    },

    async reopenReview(userId, id) {
      const rows = await db
        .update(cvDocument)
        .set({ reviewOutcome: null, reviewedAt: null, updatedAt: sql`now()` })
        .where(and(owned(userId, id), eq(cvDocument.reviewOutcome, "applied")))
        .returning({ id: cvDocument.id });
      return rows.length > 0;
    },

    async delete(userId, id) {
      const rows = await db
        .delete(cvDocument)
        .where(owned(userId, id))
        .returning({ id: cvDocument.id });
      return rows.length > 0;
    },

    async listStale({ pendingBefore, activeBefore, limit }) {
      return db
        .select({
          id: cvDocument.id,
          userId: cvDocument.userId,
          status: cvDocument.status,
          attempts: cvDocument.attempts,
          updatedAt: cvDocument.updatedAt,
          storageKey: cvDocument.storageKey,
        })
        .from(cvDocument)
        .where(
          or(
            and(eq(cvDocument.status, "pending"), lt(cvDocument.updatedAt, pendingBefore)),
            and(
              inArray(cvDocument.status, ["scanning", "extracting"]),
              lt(cvDocument.updatedAt, activeBefore),
            ),
          ),
        )
        .orderBy(asc(cvDocument.updatedAt))
        .limit(limit);
    },

    async listDueForPurge(now, limit) {
      return db
        .select({ id: cvDocument.id, userId: cvDocument.userId, storageKey: cvDocument.storageKey })
        .from(cvDocument)
        .where(and(isNotNull(cvDocument.purgeAfter), lt(cvDocument.purgeAfter, now)))
        .orderBy(asc(cvDocument.purgeAfter))
        .limit(limit);
    },
  });
}
