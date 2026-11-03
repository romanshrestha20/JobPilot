import { and, asc, eq, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import type { EntryRepository } from "../entries";
import { fromStoredMonth, toStoredMonth } from "../entry-fields";
import { candidateEducation } from "../schema";
import { type CandidateEducationDto, EDUCATION_LIMITS, type EducationInput } from "./validation";
import { guardRepository } from "@/lib/db-error";

export type CandidateEducationRecord = typeof candidateEducation.$inferSelect;

const toColumns = (data: EducationInput) => ({
  institution: data.institution,
  qualification: data.qualification,
  fieldOfStudy: data.fieldOfStudy,
  startMonth: toStoredMonth(data.startMonth),
  endMonth: toStoredMonth(data.endMonth),
  description: data.description,
});

export function toEducationDto(record: CandidateEducationRecord): CandidateEducationDto {
  return {
    id: record.id,
    institution: record.institution,
    qualification: record.qualification,
    fieldOfStudy: record.fieldOfStudy,
    startMonth: fromStoredMonth(record.startMonth),
    endMonth: fromStoredMonth(record.endMonth),
    description: record.description,
    updatedAt: record.updatedAt,
  };
}

type Transaction = Parameters<Parameters<PostgresJsDatabase["transaction"]>[0]>[0];

/**
 * Serializes writes of one user's entries for the rest of the transaction, then counts them, so
 * two simultaneous requests cannot both pass the limit. Different users never wait for each other.
 */
async function lockAndCount(tx: Transaction, userId: string): Promise<number> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${"candidate_education:" + userId}, 0))`,
  );
  const [{ count }] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(candidateEducation)
    .where(eq(candidateEducation.userId, userId));
  return count;
}

export function createEducationRepository(
  db: PostgresJsDatabase,
): EntryRepository<EducationInput, CandidateEducationRecord> {
  // Database failures are replaced by sanitized errors (see src/lib/db-error.ts).
  return guardRepository({
    async listByUserId(userId) {
      return (
        db
          .select()
          .from(candidateEducation)
          .where(eq(candidateEducation.userId, userId))
          // Ongoing first, then the most recent: the usual CV order.
          .orderBy(
            sql`${candidateEducation.endMonth} desc nulls first`,
            sql`${candidateEducation.startMonth} desc nulls last`,
            asc(candidateEducation.id),
          )
          // Bounded: a user can never hold more than the limit.
          .limit(EDUCATION_LIMITS.maxEntries)
      );
    },

    async create(userId, data) {
      return db.transaction(async (tx) => {
        const count = await lockAndCount(tx, userId);
        if (count >= EDUCATION_LIMITS.maxEntries) {
          return { ok: false, reason: "limit_reached" } as const;
        }
        const [row] = await tx
          .insert(candidateEducation)
          .values({ userId, ...toColumns(data) })
          .returning();
        return { ok: true, entry: row } as const;
      });
    },

    async update(userId, id, data) {
      const [row] = await db
        .update(candidateEducation)
        .set({ ...toColumns(data), updatedAt: sql`now()` })
        // The owner is part of the WHERE clause: someone else's id matches nothing.
        .where(and(eq(candidateEducation.id, id), eq(candidateEducation.userId, userId)))
        .returning();
      return row ?? null;
    },

    async delete(userId, id) {
      const rows = await db
        .delete(candidateEducation)
        .where(and(eq(candidateEducation.id, id), eq(candidateEducation.userId, userId)))
        .returning({ id: candidateEducation.id });
      return rows.length > 0;
    },
  });
}
