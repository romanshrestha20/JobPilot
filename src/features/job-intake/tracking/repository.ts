import { and, count, desc, eq, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { guardRepository } from "@/lib/db-error";
import { applicationEvent, applicationNote, jobPosting } from "../schema";
import type { DatesInput } from "./validation";

export type NoteRecord = Pick<typeof applicationNote.$inferSelect, "id" | "body" | "createdAt">;
export type EventRecord = Pick<
  typeof applicationEvent.$inferSelect,
  "id" | "fromStatus" | "toStatus" | "createdAt"
>;
export type DatesRecord = { appliedOn: string | null; followUpOn: string | null };

/**
 * Persistence port for notes, status history and application dates. Like the job repository,
 * every operation carries the owner's user id in its own SQL, and there is no way to reach a
 * note or event by its id alone.
 */
export interface TrackingRepository {
  /** Newest first, at most `limit`. Empty for a job the user does not own. */
  listNotes(userId: string, jobId: string, limit: number): Promise<NoteRecord[]>;
  /** Newest first, at most `limit`. Empty for a job the user does not own. */
  listHistory(userId: string, jobId: string, limit: number): Promise<EventRecord[]>;
  /** The new note; "limit" when the job already has `maxNotes`; null for a job not owned. */
  addNote(
    userId: string,
    jobId: string,
    body: string,
    maxNotes: number,
  ): Promise<NoteRecord | "limit" | null>;
  /** True when a note of this user, on this job, was deleted. */
  deleteNote(userId: string, jobId: string, noteId: string): Promise<boolean>;
  /** Replaces both dates of a job owned by `userId`; null when no such row exists. */
  updateDates(userId: string, jobId: string, dates: DatesInput): Promise<DatesRecord | null>;
}

export function createTrackingRepository(db: PostgresJsDatabase): TrackingRepository {
  // Database failures are replaced by sanitized errors (see src/lib/db-error.ts).
  return guardRepository({
    async listNotes(userId, jobId, limit) {
      return db
        .select({
          id: applicationNote.id,
          body: applicationNote.body,
          createdAt: applicationNote.createdAt,
        })
        .from(applicationNote)
        .where(and(eq(applicationNote.jobId, jobId), eq(applicationNote.userId, userId)))
        .orderBy(desc(applicationNote.createdAt), desc(applicationNote.id))
        .limit(limit);
    },

    async listHistory(userId, jobId, limit) {
      return db
        .select({
          id: applicationEvent.id,
          fromStatus: applicationEvent.fromStatus,
          toStatus: applicationEvent.toStatus,
          createdAt: applicationEvent.createdAt,
        })
        .from(applicationEvent)
        .where(and(eq(applicationEvent.jobId, jobId), eq(applicationEvent.userId, userId)))
        .orderBy(desc(applicationEvent.createdAt), desc(applicationEvent.id))
        .limit(limit);
    },

    async addNote(userId, jobId, body, maxNotes) {
      // The job row is locked while the notes are counted, so simultaneous requests cannot
      // both pass the check and exceed the cap. The composite foreign key rejects a job that
      // belongs to someone else even if this ownership check were missing.
      return db.transaction(async (tx) => {
        const [job] = await tx
          .select({ id: jobPosting.id })
          .from(jobPosting)
          .where(and(eq(jobPosting.id, jobId), eq(jobPosting.userId, userId)))
          .for("update");
        if (!job) return null;

        const [{ total }] = await tx
          .select({ total: count() })
          .from(applicationNote)
          .where(and(eq(applicationNote.jobId, jobId), eq(applicationNote.userId, userId)));
        if (total >= maxNotes) return "limit" as const;

        const [note] = await tx.insert(applicationNote).values({ jobId, userId, body }).returning({
          id: applicationNote.id,
          body: applicationNote.body,
          createdAt: applicationNote.createdAt,
        });
        return note;
      });
    },

    async deleteNote(userId, jobId, noteId) {
      const deleted = await db
        .delete(applicationNote)
        .where(
          and(
            eq(applicationNote.id, noteId),
            eq(applicationNote.jobId, jobId),
            eq(applicationNote.userId, userId),
          ),
        )
        .returning({ id: applicationNote.id });
      return deleted.length > 0;
    },

    async updateDates(userId, jobId, dates) {
      const [row] = await db
        .update(jobPosting)
        .set({
          appliedOn: dates.appliedOn,
          followUpOn: dates.followUpOn,
          updatedAt: sql`now()`,
        })
        .where(and(eq(jobPosting.id, jobId), eq(jobPosting.userId, userId)))
        .returning({ appliedOn: jobPosting.appliedOn, followUpOn: jobPosting.followUpOn });
      return row ?? null;
    },
  });
}
