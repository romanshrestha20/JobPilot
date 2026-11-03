import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import type { EntryRepository } from "../entries";
import { fromStoredMonth, toStoredMonth } from "../entry-fields";
import { candidateExperience } from "../schema";
import {
  type CandidateExperienceDto,
  EXPERIENCE_LIMITS,
  type ExperienceInput,
  type ExperienceKind,
} from "./validation";
import { guardRepository } from "@/lib/db-error";

export type CandidateExperienceRecord = typeof candidateExperience.$inferSelect;

const toColumns = (data: ExperienceInput) => ({
  kind: data.kind,
  title: data.title,
  organisation: data.organisation,
  startMonth: `${data.startMonth}-01`,
  endMonth: toStoredMonth(data.endMonth),
  description: data.description,
});

export function toExperienceDto(record: CandidateExperienceRecord): CandidateExperienceDto {
  return {
    id: record.id,
    kind: record.kind as ExperienceKind,
    title: record.title,
    organisation: record.organisation,
    startMonth: record.startMonth.slice(0, 7),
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
    sql`select pg_advisory_xact_lock(hashtextextended(${"candidate_experience:" + userId}, 0))`,
  );
  const [{ count }] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(candidateExperience)
    .where(eq(candidateExperience.userId, userId));
  return count;
}

export function createExperienceRepository(
  db: PostgresJsDatabase,
): EntryRepository<ExperienceInput, CandidateExperienceRecord> {
  // Database failures are replaced by sanitized errors (see src/lib/db-error.ts).
  return guardRepository({
    async listByUserId(userId) {
      return (
        db
          .select()
          .from(candidateExperience)
          .where(eq(candidateExperience.userId, userId))
          // Ongoing first, then the most recent: the usual CV order.
          .orderBy(
            sql`${candidateExperience.endMonth} desc nulls first`,
            desc(candidateExperience.startMonth),
            asc(candidateExperience.id),
          )
          // Bounded: a user can never hold more than the limit.
          .limit(EXPERIENCE_LIMITS.maxEntries)
      );
    },

    async create(userId, data) {
      return db.transaction(async (tx) => {
        const count = await lockAndCount(tx, userId);
        if (count >= EXPERIENCE_LIMITS.maxEntries) {
          return { ok: false, reason: "limit_reached" } as const;
        }
        const [row] = await tx
          .insert(candidateExperience)
          .values({ userId, ...toColumns(data) })
          .returning();
        return { ok: true, entry: row } as const;
      });
    },

    async update(userId, id, data) {
      const [row] = await db
        .update(candidateExperience)
        .set({ ...toColumns(data), updatedAt: sql`now()` })
        // The owner is part of the WHERE clause: someone else's id matches nothing.
        .where(and(eq(candidateExperience.id, id), eq(candidateExperience.userId, userId)))
        .returning();
      return row ?? null;
    },

    async delete(userId, id) {
      const rows = await db
        .delete(candidateExperience)
        .where(and(eq(candidateExperience.id, id), eq(candidateExperience.userId, userId)))
        .returning({ id: candidateExperience.id });
      return rows.length > 0;
    },
  });
}
